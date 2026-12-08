import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/anthropic";
import { setFixtureHandler } from "@/lib/anthropic/fixture";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { diffSections } from "@/lib/icp-diff";
import {
  discardDraft,
  everyLineHasEvidence,
  getDraft,
  listVersions,
  reviseIcp,
  sampleCompanies,
  saveIcp,
  workingIcp,
} from "@/lib/services/icp";
import type { IcpReviseVars } from "@/prompts/icp-revise";
import type { IcpSamplesVars } from "@/prompts/icp-samples";
import { createUser, testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => {
  setFixtureHandler("icp_samples", undefined);
  setFixtureHandler("icp_revise", undefined);
});

describe("Sample companies", () => {
  it("names 5 companies with a one line reason, never an existing client, and stores them on the version", async () => {
    const { user, icp } = await userWithIcp(db);
    let seen: IcpSamplesVars | undefined;
    setFixtureHandler("icp_samples", (req) => {
      seen = readInput<IcpSamplesVars>(req.user);
      return {
        json: {
          samples: [
            { company: icp.sections.moreLikeThis[0]!.text, reason: "An existing client" }, // dropped
            ...["A", "B", "C", "D", "E", "F"].map((x) => ({ company: `Sample ${x}`, domain: `${x}.test`, reason: `Fits because ${x}` })),
          ],
        },
      };
    });
    const samples = await sampleCompanies(db, user.id);
    expect(samples).toHaveLength(5);
    expect(samples.map((x) => x.company)).not.toContain(icp.sections.moreLikeThis[0]!.text);
    expect(samples.every((x) => x.reason && x.id)).toBe(true);
    expect(seen!.exclude).toContain(icp.sections.moreLikeThis[0]!.text);
    expect(seen!.icp.whoWeSellTo.length).toBeGreaterThan(0);
    const row = await db.query.icpVersions.findFirst({ where: eq(s.icpVersions.id, icp.id) });
    expect(row!.samples).toEqual(samples);

    // Asking again excludes the earlier samples too.
    await sampleCompanies(db, user.id);
    expect(seen!.exclude).toEqual(expect.arrayContaining(samples.map((x) => x.company)));
  });
});

describe("Redraft from feedback", () => {
  it("thumbs down with a reason and a dictated change request produce a draft with highlighted changes and feedback evidence", async () => {
    const { user, icp } = await userWithIcp(db);
    const samples = await sampleCompanies(db, user.id);
    const draft = await reviseIcp(db, user.id, {
      request: "We only sell to companies in Bengaluru and Pune",
      votes: [
        { id: samples[0]!.id, vote: "down", note: "Agencies under 100 people never buy" },
        { id: samples[1]!.id, vote: "up" },
        { id: "not-a-sample", vote: "down", note: "ignored" },
      ],
    });

    expect(draft.status).toBe("draft");
    expect(draft.revision!.basedOnVersion).toBe(1);
    expect(draft.revision!.request).toBe("We only sell to companies in Bengaluru and Pune");
    expect(draft.revision!.summary.length).toBeGreaterThan(0);
    expect(draft.sections.exclusions.map((l) => l.text)).toContain("Agencies under 100 people never buy");
    expect(draft.sections.whoWeSellTo.map((l) => l.text)).toContain("We only sell to companies in Bengaluru and Pune");
    expect(everyLineHasEvidence(draft.sections)).toBe(true);
    const feedbackLines = [...draft.sections.exclusions, ...draft.sections.whoWeSellTo].filter((l) => l.evidence.label === "Your feedback");
    expect(feedbackLines).toHaveLength(2);

    const { added, removed } = diffSections(draft.revision!.baseSections, draft.sections);
    expect(added.size).toBe(2);
    expect(removed).toEqual([]);

    // I6: nothing is versioned until the user saves.
    expect((await listVersions(db, user.id)).map((v) => v.version)).toEqual([1]);
    const saved = await saveIcp(db, user.id, { sections: draft.sections, gapQuestions: draft.gapQuestions, source: draft.source });
    expect(saved.version).toBe(2);
    expect(await getDraft(db, user.id)).toBeUndefined();
    expect(icp.version).toBe(1);
  });

  it("passes the vote, the sample's reason and the user's note to the model, and turns invented evidence into a guess", async () => {
    const { user } = await userWithIcp(db);
    const samples = await sampleCompanies(db, user.id);
    let seen: IcpReviseVars | undefined;
    setFixtureHandler("icp_revise", (req) => {
      seen = readInput<IcpReviseVars>(req.user);
      const sections = structuredClone(seen.sections);
      sections.exclusions.push({ text: "Agencies", evidence: { type: "answer", ref: seen.feedback[0]!.id } });
      sections.whyNowSignals.push({ text: "Made up", evidence: { type: "client", ref: "00000000-0000-0000-0000-000000000000" } });
      sections.fitScoreRule.push({ text: "Also made up", evidence: { type: "answer", ref: "q-unknown" } });
      return { json: { sections, summary: "Added an exclusion for agencies." } };
    });
    const draft = await reviseIcp(db, user.id, { votes: [{ id: samples[2]!.id, vote: "down", note: "Agency" }] });
    expect(seen!.feedback).toEqual([
      { id: `f-${samples[2]!.id}`, kind: "not_a_fit", company: samples[2]!.company, companyReason: samples[2]!.reason, text: "Agency" },
    ]);
    const find = (t: string) => Object.values(draft.sections).flat().find((l) => l.text === t)!;
    expect(find("Agencies").evidence).toEqual({ type: "answer", ref: `f-${samples[2]!.id}`, label: "Your feedback" });
    expect(find("Made up").evidence.type).toBe("guess");
    expect(find("Also made up").evidence.type).toBe("guess");
  });

  it("a second round of feedback on the draft keeps highlighting against the saved version", async () => {
    const { user } = await userWithIcp(db);
    await reviseIcp(db, user.id, { request: "Only Bengaluru" });
    const second = await reviseIcp(db, user.id, { request: "Also Pune" });
    expect(second.revision!.basedOnVersion).toBe(1);
    const { added } = diffSections(second.revision!.baseSections, second.sections);
    expect(added.size).toBe(2);
    expect(await db.select().from(s.icpVersions).where(and(eq(s.icpVersions.userId, user.id), eq(s.icpVersions.status, "draft")))).toHaveLength(1);
  });

  it("needs at least one rating or a change request", async () => {
    const { user } = await userWithIcp(db);
    await expect(reviseIcp(db, user.id, { request: "  ", votes: [] })).rejects.toThrow(/Rate a sample company or say what should change/);
  });

  it("discarding the draft goes back to the saved version", async () => {
    const { user, icp } = await userWithIcp(db);
    await reviseIcp(db, user.id, { request: "Only Bengaluru" });
    await discardDraft(db, user.id);
    expect((await workingIcp(db, user.id))!.id).toBe(icp.id);
  });

  it("is scoped to the user: another user's votes and drafts do not touch this user's ICP", async () => {
    const { user, icp } = await userWithIcp(db);
    const samples = await sampleCompanies(db, user.id);
    const other = await createUser(db, "other@acme.test");
    await expect(sampleCompanies(db, other.id)).rejects.toThrow(/Draft or save an ICP first/);
    await expect(reviseIcp(db, other.id, { votes: [{ id: samples[0]!.id, vote: "down" }] })).rejects.toThrow(/Draft or save an ICP first/);
    await discardDraft(db, other.id);
    expect(await getDraft(db, user.id)).toBeUndefined();
    expect((await workingIcp(db, user.id))!.id).toBe(icp.id);
  });
});
