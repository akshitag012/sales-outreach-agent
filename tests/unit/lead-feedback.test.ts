import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/llm";
import { fixtureLog } from "@/lib/llm/fixture";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { companyKey, connectionsAtLeads, importConnections, parseLinkedInConnections, setWarmIntro } from "@/lib/services/connections";
import { approveMessage, draftLeadMessages } from "@/lib/services/drafts";
import { buildRunContext, likeLead, rejectLead } from "@/lib/services/research";
import { getVoiceProfile } from "@/lib/services/voice";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { createUser, testDb, userWithIcp } from "../helpers";

// The shape of LinkedIn's export, including the notes it puts above the header.
const EXPORT = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Priya,Nair,https://www.linkedin.com/in/priya-nair,,Halden Software Pvt. Ltd.,"Director, People",15 Mar 2024
Arun,Shah,https://www.linkedin.com/in/arun-shah,arun@x.test,Kestrel Payments,CFO,02 Jan 2025
Bad,Url,https://evil.test/in/x,,Halden Software,Engineer,01 Feb 2023
`;

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});

async function lead(userId: string, company: string, extra: Partial<typeof s.leads.$inferInsert> = {}) {
  const [l] = await db.insert(s.leads).values({ userId, company, domain: `${company.toLowerCase().replace(/\W+/g, "-")}.test`, stakeholderName: "Nisha Varghese", email: "nisha@halden.test", reason: `${company} is rolling out AI to 1,400 staff.`, ...extra }).returning();
  return l!;
}

describe("LinkedIn connections export", () => {
  it("reads LinkedIn's file, skipping the notes, keeping quoted commas, and never storing a non LinkedIn URL", () => {
    const rows = parseLinkedInConnections(EXPORT);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ fullName: "Priya Nair", company: "Halden Software Pvt. Ltd.", position: "Director, People", email: null, profileUrl: "https://www.linkedin.com/in/priya-nair", connectedOn: "2024-03-15" });
    expect(rows[2]!.profileUrl).toBeNull();
    expect(() => parseLinkedInConnections("name,company\nA,B")).toThrow(/Connections.csv/);
  });

  it("matches connections to leads by company, ignoring suffixes like Pvt Ltd", async () => {
    expect(companyKey("Halden Software Pvt. Ltd.")).toBe(companyKey("halden software"));
    const { user } = await userWithIcp(db);
    expect(await importConnections(db, user.id, EXPORT)).toBe(3);
    const halden = await lead(user.id, "Halden Software");
    const other = await lead(user.id, "Brightpath Fintech");
    const warm = await connectionsAtLeads(db, user.id, [halden, other]);
    expect(warm.get(halden.id)!.map((c) => c.fullName).sort()).toEqual(["Bad Url", "Priya Nair"]);
    expect(warm.get(other.id)).toEqual([]);
  });

  it("an upload replaces the old list, and another user's connections never match", async () => {
    const { user } = await userWithIcp(db);
    const other = await createUser(db, "other@acme.test");
    await importConnections(db, other.id, EXPORT);
    const halden = await lead(user.id, "Halden Software");
    expect((await connectionsAtLeads(db, user.id, [halden])).get(halden.id)).toEqual([]);
    await importConnections(db, user.id, EXPORT);
    await importConnections(db, user.id, EXPORT.split("\n").slice(0, 5).join("\n"));
    expect(await db.$count(s.connections, eq(s.connections.userId, user.id))).toBe(1);
  });
});

describe("Lead feedback", () => {
  it("liked and rejected leads, with the user's reasons, reach the next research run", async () => {
    const { user } = await userWithIcp(db);
    const good = await lead(user.id, "Halden Software");
    const bad = await lead(user.id, "Brightpath Fintech");
    await likeLead(db, user.id, good.id, "Large non tech team rolling out AI");
    await rejectLead(db, user.id, bad.id, "Too small");
    const ctx = await buildRunContext(db, user.id, { google: fixtureGoogle(), checkUrl: async () => true });
    expect(ctx.likedLeads).toEqual(["Halden Software: Large non tech team rolling out AI"]);
    expect(ctx.rejectionReasons).toEqual(["Too small"]);
    const row = await db.query.leads.findFirst({ where: eq(s.leads.id, bad.id) });
    expect(row).toMatchObject({ fitFeedback: "bad", fitNote: "Too small", outreachStatus: "rejected" });
  });

  it("a user cannot like or annotate another user's lead", async () => {
    const { user } = await userWithIcp(db);
    const other = await createUser(db, "other@acme.test");
    const theirs = await lead(other.id, "Halden Software");
    await expect(likeLead(db, user.id, theirs.id, "")).rejects.toThrow(/not found/);
    await expect(setWarmIntro(db, user.id, theirs.id, "Priya Nair")).rejects.toThrow(/not found/);
  });
});

describe("Warm intro and edits in drafting", () => {
  it("passes the person they both know to the draft writer", async () => {
    const { user } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software", { linkedinUrl: "https://www.linkedin.com/in/n" });
    await setWarmIntro(db, user.id, l.id, "Priya Nair");
    await draftLeadMessages(db, user.id, l.id, { google: fixtureGoogle() });
    const vars = fixtureLog().filter((r) => r.step === "draft_writer").map((r) => readInput<DraftWriterVars>(r.user));
    expect(vars.length).toBeGreaterThan(0);
    for (const v of vars) expect(v.warmIntro).toBe("Priya Nair");
  });

  it("a draft the user rewrote before approving becomes a voice example used by the next drafts", async () => {
    const { user } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software", { linkedinUrl: "https://www.linkedin.com/in/n" });
    const [first] = await draftLeadMessages(db, user.id, l.id, { google: fixtureGoogle() });
    const msg = (await db.select().from(s.messages).where(eq(s.messages.leadId, l.id))).find((m) => m.channel === "linkedin")!;
    expect(first).toBeTruthy();
    const mine = "Hi Nisha, saw Halden is giving 1,400 people an AI assistant. I run two hour sessions where they build something real. Worth a look?";
    await approveMessage(db, user.id, msg.id, { body: mine }, { google: fixtureGoogle() });
    const voice = await getVoiceProfile(db, user.id);
    expect(voice!.examples[0]).toMatchObject({ body: mine, source: "edited" });

    const next = await lead(user.id, "Brightpath Fintech", { linkedinUrl: "https://www.linkedin.com/in/b" });
    fixtureLog().length = 0;
    await draftLeadMessages(db, user.id, next.id, { google: fixtureGoogle() });
    const v = readInput<DraftWriterVars>(fixtureLog().find((r) => r.step === "draft_writer")!.user);
    expect(v.voice.examples[0]!.body).toBe(mine);
  });

  it("a small fix is not treated as the user's own writing", async () => {
    const { user } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software", { linkedinUrl: "https://www.linkedin.com/in/n" });
    await draftLeadMessages(db, user.id, l.id, { google: fixtureGoogle() });
    const msg = (await db.select().from(s.messages).where(eq(s.messages.leadId, l.id))).find((m) => m.channel === "linkedin")!;
    await approveMessage(db, user.id, msg.id, { body: msg.generatedText.replace(/\.$/, "!") }, { google: fixtureGoogle() });
    expect(await getVoiceProfile(db, user.id)).toBeUndefined();
  });
});
