import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { runStep } from "@/lib/llm";
import { setFixtureHandler } from "@/lib/llm/fixture";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { discoverClients } from "@/lib/services/discovery";
import {
  draftIcp,
  everyLineHasEvidence,
  getDraft,
  listClients,
  saveIcp,
  setClientKept,
  MIN_CLIENTS_FOR_DRAFT,
} from "@/lib/services/icp";
import { clientDiscoveryPrompt } from "@/prompts/client-discovery";
import { z } from "zod";
import { connectedUser, testDb } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => {
  setFixtureHandler("client_discovery", undefined);
  setFixtureHandler("icp_draft", undefined);
});

describe("M2 acceptance: client discovery (I1)", () => {
  it("with a fixture inbox holding 8 client threads, lists at least 6", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    const n = await discoverClients(db, user.id, google);
    const rows = await listClients(db, user.id);
    expect(n).toBeGreaterThanOrEqual(6);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const domains = rows.map((r) => r.domain);
    expect(domains).not.toContain("notion.so"); // a supplier
    expect(domains).not.toContain("gmail.com"); // personal
    for (const r of rows) {
      expect(r.evidenceRef).toBeTruthy();
      expect(r.evidenceUrl).toMatch(/^https:\/\/(mail|calendar)\.google\.com\//);
    }
    expect(rows.some((r) => r.evidenceType === "repeat_meetings")).toBe(true);
    const u = await db.query.users.findFirst({ where: eq(s.users.id, user.id) });
    expect(u?.discoveryStatus).toBe("done");
  });

  it("drops clients whose evidence id was not in the data it was given", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    setFixtureHandler("client_discovery", () => ({
      json: { clients: [{ company: "Made Up Co", domain: "madeup.com", evidenceType: "invoice", evidenceRef: "invented-id" }] },
    }));
    expect(await discoverClients(db, user.id, google)).toBe(0);
  });

  it("a client the user removed does not come back with the next scan", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await discoverClients(db, user.id, google);
    const [removed] = await listClients(db, user.id);
    await setClientKept(db, user.id, removed!.id, false);
    await discoverClients(db, user.id, google);
    const same = (await listClients(db, user.id)).filter((c) => c.company === removed!.company);
    expect(same.map((c) => c.kept)).toEqual([false]);
  });

  it("with an empty inbox finds no clients, so the questionnaire path applies (I5)", async () => {
    const { user, google } = await connectedUser(db, "empty@acme.test");
    const n = await discoverClients(db, user.id, google);
    expect(n).toBeLessThan(MIN_CLIENTS_FOR_DRAFT);
    await expect(draftIcp(db, user.id)).rejects.toThrow(/At least 5 clients/);
  });
});

describe("M2 acceptance: ICP draft and versions (I2 to I6)", () => {
  it("drafts from clients only, never from companies the quick setup suggested", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await discoverClients(db, user.id, google);
    await db.insert(s.clients).values({ userId: user.id, company: "Saffron Table", relation: "example", evidenceType: "suggested", evidenceRef: "suggested" });
    const draft = await draftIcp(db, user.id);
    expect(JSON.stringify(draft.sections)).not.toContain("Saffron Table");
    const [one, ...rest] = (await listClients(db, user.id)).filter((c) => c.relation !== "example");
    await db.update(s.clients).set({ relation: "example" }).where(inArray(s.clients.id, rest.map((c) => c.id)));
    expect(one).toBeTruthy();
    await expect(draftIcp(db, user.id)).rejects.toThrow(/At least 5 clients/);
  });

  it("the saved ICP has evidence or Guess on every line, and saving makes versions", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await discoverClients(db, user.id, google);
    const clients = await listClients(db, user.id);
    await setClientKept(db, user.id, clients[0]!.id, false); // I2

    const draft = await draftIcp(db, user.id);
    expect(draft.status).toBe("draft");
    expect(everyLineHasEvidence(draft.sections)).toBe(true);
    expect(draft.gapQuestions.length).toBeLessThanOrEqual(5); // I5
    const cited = JSON.stringify(draft.sections);
    expect(cited).not.toContain(clients[0]!.id); // removed client is not evidence

    const v1 = await saveIcp(db, user.id, { sections: draft.sections, gapQuestions: draft.gapQuestions, source: "discovery" });
    expect(v1.version).toBe(1);
    expect(v1.isCurrent).toBe(true);
    expect(everyLineHasEvidence(v1.sections)).toBe(true);
    expect(await getDraft(db, user.id)).toBeUndefined();

    const edited = { ...v1.sections, exclusions: [...v1.sections.exclusions, { text: "Agencies", evidence: { type: "answer" as const, label: "Added by you" } }] };
    const v2 = await saveIcp(db, user.id, { sections: edited, gapQuestions: [], source: "discovery" });
    expect(v2.version).toBe(2);
    const all = await db.select().from(s.icpVersions).where(eq(s.icpVersions.userId, user.id));
    expect(all.filter((r) => r.isCurrent).map((r) => r.version)).toEqual([2]);
    const saved = await db.select().from(s.events).where(eq(s.events.type, "icp_saved"));
    expect(saved.map((e) => e.payload.editedLines).sort()).toEqual([0, 1]);
  });

  it("relabels evidence pointing at unknown clients as Guess (I4)", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await discoverClients(db, user.id, google);
    setFixtureHandler("icp_draft", () => ({
      json: {
        sections: {
          whoWeSellTo: [{ text: "Banks", evidence: { type: "client", ref: "not-a-client" } }],
          moreLikeThis: [],
          whyNowSignals: [],
          whoToContact: [],
          exclusions: [],
          fitScoreRule: [],
        },
        gapQuestions: [],
      },
    }));
    const draft = await draftIcp(db, user.id);
    expect(draft.sections.whoWeSellTo[0]!.evidence).toEqual({ type: "guess" });
  });

  it("answers to gap questions are passed to the redraft and cited", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await discoverClients(db, user.id, google);
    const first = await draftIcp(db, user.id);
    const answers = first.gapQuestions.map((q, i) => ({ ...q, answer: i === 0 ? "Ad agencies" : "" }));
    const second = await draftIcp(db, user.id, answers);
    expect(second.sections.exclusions[0]).toMatchObject({ text: "Ad agencies", evidence: { type: "answer", ref: "q1" } });
  });

  it("questionnaire answers save as a version with answer evidence", async () => {
    const { user } = await connectedUser(db, "empty@acme.test");
    const v = await saveIcp(db, user.id, {
      source: "questionnaire",
      gapQuestions: [],
      sections: {
        whoWeSellTo: [{ text: "Private schools", evidence: { type: "answer", ref: "whoWeSellTo", label: "Your answer" } }],
        moreLikeThis: [],
        whyNowSignals: [],
        whoToContact: [{ text: "Principal", title: "Principal", subPersona: "School head", caresAbout: "Outcomes", evidence: { type: "answer", ref: "whoToContact" } }],
        exclusions: [],
        fitScoreRule: [],
      },
    });
    expect(v.version).toBe(1);
    expect(everyLineHasEvidence(v.sections)).toBe(true);
  });
});

describe("LLM steps", () => {
  it("retries an invalid response once and records both calls", async () => {
    const { user } = await connectedUser(db, "founder@acme.test");
    let calls = 0;
    setFixtureHandler("client_discovery", () => (++calls === 1 ? { text: "not json" } : { json: { clients: [] } }));
    const res = await runStep(db, {
      userId: user.id,
      prompt: clientDiscoveryPrompt,
      vars: { userDomain: "acme.test", candidates: [] },
      schema: z.object({ clients: z.array(z.unknown()) }),
      tier: "sonnet",
    });
    expect(res.data.clients).toEqual([]);
    const rows = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, user.id));
    expect(rows.map((r) => r.ok)).toEqual([false, true]);
    expect(rows.every((r) => r.promptVersion === clientDiscoveryPrompt.version)).toBe(true);
    expect(rows[1]!.costUsd).toBeGreaterThan(0);
  });

  it("marks the step failed after a second invalid response", async () => {
    const { user } = await connectedUser(db, "founder@acme.test");
    setFixtureHandler("client_discovery", () => ({ text: "still not json" }));
    await expect(
      runStep(db, {
        userId: user.id,
        prompt: clientDiscoveryPrompt,
        vars: { userDomain: "acme.test", candidates: [] },
        schema: z.object({ clients: z.array(z.unknown()) }),
        tier: "sonnet",
      }),
    ).rejects.toThrow(/invalid response/);
  });
});
