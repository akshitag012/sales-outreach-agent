import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { freshAsk, wholeAsk } from "@/lib/closing-line";
import { LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { refreshClosingLines } from "@/lib/services/closing-lines";
import { stockAsk } from "@/lib/voice-lint";
import { DISCOVERY_ASK, DISCOVERY_ASK_SHORT, FOLLOW_UP_ASK, STOCK_ASKS } from "@/prompts/baseline-voice";
import { createUser, testDb } from "../helpers";

const NEWS = "Hi Anika,\n\nI read that Helio Health is opening 12 clinics.\n\nWe place trained nurses within 10 days.";
const LAST = "Would love to do a 20 minute discovery call to understand where you are and find ways to work together.";

describe("The closing line in a draft", () => {
  it("takes the place of every stock line, and of the baseline's earlier one", () => {
    const old = [...STOCK_ASKS, LAST, LAST.replace("where you are", "where you are with the clinics"), LAST.replace("Would love", "I’d love"), "If it fits, would 20 minutes next week be useful?"];
    for (const line of old) expect(freshAsk(`${NEWS}\n\n${line}\n\nSam`, "email"), line).toBe(`${NEWS}\n\n${DISCOVERY_ASK}\n\nSam`);
  });

  it("leaves a draft without such a line exactly as it is", () => {
    for (const line of [DISCOVERY_ASK, "I'd love to buy you a coffee.", "Would it help to see the outline?", "Dr. Rao said 3.5 days is enough."]) {
      const body = `${NEWS}\n\n${line}  \n\nSam`;
      expect(freshAsk(body, "email")).toBe(body);
    }
  });

  it("keeps what the same sentence says before it asks", () => {
    expect(freshAsk("Hi Anika, we run half day sessions for ward managers, would 20 minutes next week be useful?", "email")).toBe(`Hi Anika, we run half day sessions for ward managers. ${DISCOVERY_ASK}`);
  });

  it("says it once, whatever was there", () => {
    const twice = freshAsk(`${NEWS} Worth a quick chat? Would 20 minutes next week be useful?`, "email");
    expect(twice).toBe(`${NEWS} ${DISCOVERY_ASK}`);
    expect(freshAsk(`${NEWS}\n\n${DISCOVERY_ASK} Open to a quick call?`, "email")).toBe(`${NEWS}\n\n${DISCOVERY_ASK}`);
  });

  it("keeps a LinkedIn note inside its limit, and gives a follow up its own words", () => {
    const note = "Hi Anika, saw Helio Health is opening 12 clinics. Would 20 minutes next week be useful? - Sam";
    expect(wholeAsk(freshAsk(note, "linkedin"))).toBe(`Hi Anika, saw Helio Health is opening 12 clinics. ${DISCOVERY_ASK} - Sam`);
    const long = `Hi Anika, ${"we place trained nurses in new clinics and stay for a month. ".repeat(3)}We train ward managers. Would 20 minutes next week be useful? - Sam`;
    const got = wholeAsk(freshAsk(long, "linkedin"));
    expect(got).toContain(`${DISCOVERY_ASK_SHORT} - Sam`);
    expect(got.length).toBeLessThan(LINKEDIN_MAX_CHARS);
    expect(freshAsk("One more idea for the clinics. Worth a quick chat?", "email", false)).toBe(`One more idea for the clinics. ${FOLLOW_UP_ASK}`);
    expect(stockAsk(FOLLOW_UP_ASK)).toBeNull();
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
      full: await add({ channel: "linkedin", generatedText: `Hi Anika, ${"x".repeat(240)}. Would 20 minutes next week be useful?` }),
      approved: await add({ status: "approved", approvedText: old }),
      sent: await add({ status: "sent", approvedText: old }),
      fine: await add({ generatedText: `${NEWS} I'd love to buy you a coffee.` }),
    };
    expect(await refreshClosingLines(db)).toBe(5);
    const get = async (id: string) => (await db.query.messages.findFirst({ where: eq(s.messages.id, id) }))!;
    const fresh = `${NEWS}\n\n${DISCOVERY_ASK}\n\nSam`;
    expect(await get(ids.plain)).toMatchObject({ generatedText: fresh, status: "drafted", quality: { pass: true, reasons: [] } });
    // The other checks stopped at the stock line, so a person is asked to read it.
    expect(await get(ids.onlyStock)).toMatchObject({ generatedText: fresh, status: "flagged", quality: { reasons: ["The closing line was changed. Read it once before you approve it."] } });
    expect(await get(ids.more)).toMatchObject({ generatedText: fresh, status: "flagged", quality: { reasons: ["It names a date the source does not."] } });
    expect((await get(ids.follow)).generatedText).toContain(FOLLOW_UP_ASK);
    expect(await get(ids.full)).toMatchObject({ status: "flagged", quality: { reasons: [expect.stringContaining("must be under 300")] } });
    for (const id of [ids.approved, ids.sent]) expect(await get(id)).toMatchObject({ generatedText: old, approvedText: old });
    expect((await get(ids.fine)).status).toBe("drafted");
    expect(await refreshClosingLines(db)).toBe(0);
  });
});
