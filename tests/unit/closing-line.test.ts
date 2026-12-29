import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { freshAsk, freshDraft, wholeAsk } from "@/lib/closing-line";
import { LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { fixtureGoogle } from "@/lib/google/fixture";
import { refreshClosingLines } from "@/lib/services/closing-lines";
import { approveMessage } from "@/lib/services/drafts";
import { stockAsk } from "@/lib/voice-lint";
import { DISCOVERY_ASK, DISCOVERY_ASK_SHORT, FOLLOW_UP_ASK, STOCK_ASKS } from "@/prompts/baseline-voice";
import { createUser, testDb } from "../helpers";

const NEWS = "Hi Anika,\n\nI read that Helio Health is opening 12 clinics.\n\nWe place trained nurses within 10 days.";
const LAST = "Would love to do a 20 minute discovery call to understand where you are and find ways to work together.";

describe("The closing line in a draft", () => {
  it("takes the place of every stock question, and of the baseline's earlier line", () => {
    const old = [
      ...STOCK_ASKS,
      LAST,
      LAST.replace("where you are", "where you are with the clinics"),
      LAST.replace("where you are", "where you are with the U.S. launch at Dr. Agarwal's clinics"),
      LAST.replace("Would love", "I’d love"),
      "Would 20 mins next week be useful to talk through the first intake?",
      "Would 20 minutes some time next week work for you?",
      "Would you be open to a quick 15 minute call next week?",
    ];
    for (const line of old) expect(freshAsk(`${NEWS}\n\n${line}\n\nSam`, "email"), line).toBe(`${NEWS}\n\n${DISCOVERY_ASK}\n\nSam`);
  });

  it("leaves everything else exactly as it is, and lets the checks ask the writer for a change", () => {
    for (const line of [
      DISCOVERY_ASK,
      FOLLOW_UP_ASK,
      "I'd love to buy you a coffee.",
      "Would it help to see the outline?",
      "Dr. Rao said 3.5 days is enough.",
      "Good to have that quick chat in March.",
      "We train new ward managers in half day sessions, and I can show you the outline on a quick call.",
      "I'd love to do a 20 minute discovery call to show you our price calculator and what it says for Helio.",
      "Would you be open to a 10 minute intro call with our founder Priya?",
      "If 20 minutes works, pick any slot here: https://cal.example/sam",
      "Do you have 20 minutes at 10 a.m. on Tuesday?",
      "Kya hum agle hafte ek quick call kar sakte hain?",
      "Haben Sie nächste Woche Zeit für einen quick call?",
      "Is it worth a quick chat?",
    ]) {
      const body = `${NEWS}\n\n${line}  \n\nSam`;
      expect(freshAsk(body, "email"), line).toBe(body);
    }
  });

  it("keeps what the same sentence says before it asks", () => {
    const got = (line: string) => freshAsk(line, "email");
    expect(got("Hi Anika, we run half day sessions for ward managers, would 20 minutes next week be useful?")).toBe(`Hi Anika, we run half day sessions for ward managers. ${DISCOVERY_ASK}`);
    expect(got("Hi Anika, would 20 minutes next week be useful to talk about the new clinics?")).toBe(`Hi Anika, ${DISCOVERY_ASK}`);
    for (const start of ["If it fits,", "With 12 clinics opening this summer,", "Before the first clinic opens in June,", "The first clinic opens in June, so"]) {
      expect(got(`${start} would 20 minutes next week be useful?`)).toBe(`${start} ${DISCOVERY_ASK}`);
    }
  });

  it("says it once, whatever was there", () => {
    const twice = freshAsk(`${NEWS} Worth a quick chat? Would 20 minutes next week be useful?`, "email");
    expect(twice).toBe(`${NEWS} ${DISCOVERY_ASK}`);
    expect(freshAsk(`${NEWS}\n\n${DISCOVERY_ASK} Open to a quick call?`, "email")).toBe(`${NEWS}\n\n${DISCOVERY_ASK}`);
    expect(freshAsk(`${NEWS}\n\nWorth a quick chat?\n\n${DISCOVERY_ASK}`, "email")).toBe(`${NEWS}\n\n${DISCOVERY_ASK}`);
  });

  it("keeps a LinkedIn note inside its limit, and gives a follow up its own words", () => {
    const note = "Hi Anika, good to have that quick chat in March, and I saw Helio is opening 12 clinics. Would 20 minutes next week be useful? - Sam";
    expect(wholeAsk(freshAsk(note, "linkedin"))).toBe(`Hi Anika, good to have that quick chat in March, and I saw Helio is opening 12 clinics. ${DISCOVERY_ASK} - Sam`);
    const long = `Hi Anika, ${"we place trained nurses in new clinics and stay for a month. ".repeat(3)}We train ward managers. Would 20 minutes next week be useful? - Sam`;
    const got = wholeAsk(freshAsk(long, "linkedin"));
    expect(got).toContain(`${DISCOVERY_ASK_SHORT} - Sam`);
    expect(got.length).toBeLessThan(LINKEDIN_MAX_CHARS);
    expect(freshAsk("One more idea for the clinics. Worth a quick chat?", "email", false)).toBe(`One more idea for the clinics. ${FOLLOW_UP_ASK}`);
    expect(stockAsk(FOLLOW_UP_ASK)).toBeNull();
  });

  it("never touches the user's own signature", () => {
    const sender = { name: "Sam Rao", signature: "Sam Rao\nDo you have 15 minutes? https://cal.example/sam" };
    const o = { channel: "email" as const, first: true, sender, company: "Helio Health" };
    for (const line of [DISCOVERY_ASK, "I'd love to buy you a coffee."]) {
      const text = `${NEWS}\n\n${line}\n\n${sender.signature}`;
      expect(freshDraft(text, o)).toBe(text);
    }
    expect(freshDraft(`${NEWS}\n\nWorth a quick chat?\n\n${sender.signature}`, o)).toBe(`${NEWS}\n\n${DISCOVERY_ASK}\n\n${sender.signature}`);
    expect(freshDraft("Hi Anika. Worth a quick chat? - Sam", { ...o, channel: "linkedin" })).toBe(`Hi Anika. ${DISCOVERY_ASK} - Sam`);
  });
});

describe("Drafts that already wait for review", () => {
  it("get the new line once, and approved and sent messages stay as they are", async () => {
    const db = await testDb();
    const user = await createUser(db, "a@acme.test");
    const [lead] = await db.insert(s.leads).values({ userId: user.id, company: "Helio Health" }).returning();
    const old = `${NEWS}\n\nWould 20 minutes next week be useful?\n\nSam`;
    const add = async (o: Partial<typeof s.messages.$inferInsert>) => (await db.insert(s.messages).values({ userId: user.id, leadId: lead!.id, channel: "email", generatedText: old, status: "drafted", ...o }).returning())[0]!.id;
    const stock = 'Replace the stock line "would 20 minutes next week be useful". Invite them to a call in a plain sentence, as a statement.';
    const ids = {
      plain: await add({ quality: { pass: true, reasons: [], attempts: 1 } }),
      onlyStock: await add({ status: "flagged", quality: { pass: false, reasons: [stock], attempts: 2 } }),
      more: await add({ status: "flagged", quality: { pass: false, reasons: [stock, "It names a date the source does not."], attempts: 2 } }),
      follow: await add({ stepNumber: 1 }),
      // No room for the line: these could be approved before, so they still can be.
      full: await add({ channel: "linkedin", generatedText: `Hi Anika, ${"x".repeat(240)}. Would 20 minutes next week be useful?` }),
      fullEmail: await add({ generatedText: `${"word ".repeat(114)}\n\nWorth a quick chat?` }),
      // Room for the short form only.
      nearly: await add({ generatedText: `${"word ".repeat(108)}\n\nWorth a quick chat?` }),
      // Reasons that the new line settles go.
      two: await add({ status: "flagged", channel: "linkedin", generatedText: "Hi Anika, how is the clinic? Worth a quick chat?", quality: { pass: false, reasons: ["Ask one question only; this draft asks 2.", "The LinkedIn message is 316 characters; it must be under 300."], attempts: 2 } }),
      approved: await add({ status: "approved", approvedText: old }),
      sent: await add({ status: "sent", approvedText: old }),
      fine: await add({ generatedText: `${NEWS} I'd love to buy you a coffee.` }),
    };
    expect(await refreshClosingLines(db)).toBe(6);
    const get = async (id: string) => (await db.query.messages.findFirst({ where: eq(s.messages.id, id) }))!;
    const fresh = `${NEWS}\n\n${DISCOVERY_ASK}\n\nSam`;
    expect(await get(ids.plain)).toMatchObject({ generatedText: fresh, status: "drafted", quality: { pass: true, reasons: [] } });
    // The other checks stopped at the stock line, so a person is asked to read it.
    expect(await get(ids.onlyStock)).toMatchObject({ generatedText: fresh, status: "flagged", quality: { reasons: ["The closing line was changed. Read it once before you approve it."] } });
    expect(await get(ids.more)).toMatchObject({ generatedText: fresh, status: "flagged", quality: { reasons: ["It names a date the source does not."] } });
    expect((await get(ids.follow)).generatedText).toContain(FOLLOW_UP_ASK);
    for (const id of [ids.full, ids.fullEmail]) expect(await get(id)).toMatchObject({ status: "drafted", generatedText: expect.stringMatching(/(useful|chat)\?$/) });
    expect((await get(ids.nearly)).generatedText).toContain(DISCOVERY_ASK_SHORT);
    expect(await get(ids.two)).toMatchObject({ generatedText: `Hi Anika, how is the clinic? ${DISCOVERY_ASK}`, quality: { reasons: ["The closing line was changed. Read it once before you approve it."] } });
    for (const id of [ids.approved, ids.sent]) expect(await get(id)).toMatchObject({ generatedText: old, approvedText: old });
    expect((await get(ids.fine)).status).toBe("drafted");
    expect(await refreshClosingLines(db)).toBe(0);
  });

  it("approving from a page that still shows the old line is not taken for the user's own rewrite", async () => {
    const db = await testDb();
    const user = await createUser(db, "open-page@acme.test");
    const [lead] = await db.insert(s.leads).values({ userId: user.id, company: "Helio Health", email: "anika@helio-health.test", outreachStatus: "drafted" }).returning();
    const old = `${NEWS}\n\nWould 20 minutes next week be useful?`;
    const add = async () => (await db.insert(s.messages).values({ userId: user.id, leadId: lead!.id, channel: "email", subject: "The clinics", generatedText: old, status: "drafted" }).returning())[0]!.id;
    const [asShown, rewritten] = [await add(), await add()];
    await refreshClosingLines(db);
    const examples = async () => (await db.query.voiceProfiles.findFirst({ where: eq(s.voiceProfiles.userId, user.id) }))?.examples ?? [];
    const approve = (id: string, body: string) => approveMessage(db, user.id, id, { subject: "The clinics", body }, { google: fixtureGoogle() }, { saveToGmail: false });
    expect((await approve(asShown, old)).approvedText).toBe(old);
    expect(await examples()).toHaveLength(0);
    await approve(rewritten, "Hi Anika, 12 clinics is a lot of new staff at once. Shall I send the outline we use?");
    expect(await examples()).toHaveLength(1);
  });
});
