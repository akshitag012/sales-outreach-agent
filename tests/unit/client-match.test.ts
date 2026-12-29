import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixturePageText } from "@/lib/links";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { readInput } from "@/lib/llm";
import { checkMatch, compareLeads, figuresBacked, leadsToMatch, matchLeads, matchWaiting, standing, WHY_MAX_WORDS, type MatchReply } from "@/lib/services/client-match";
import { addClient, clientList, matchKey, removeClient, type Client } from "@/lib/services/clients";
import { userView } from "@/lib/services/user-view";
import { wordCount } from "@/lib/text";
import type { ClientMatchVars } from "@/prompts/client-match";
import { createUser, testDb } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  fixtureLog().length = 0;
});
afterEach(() => {
  setFixtureHandler("client_match", undefined);
  setFixtureHandler("company_profile", undefined);
  vi.restoreAllMocks();
});

type Known = Pick<Client, "company" | "relation" | "about" | "work" | "evidenceType">;
const burgers: Known = { company: "Acme Burgers", relation: "current", about: "Quick service restaurant chain", work: "Half day training for 140 new store managers", evidenceType: "user" };
const snacks: Known = { company: "Zesty Foods", relation: "talking", about: "Packaged snack company", work: "Training for area sales managers", evidenceType: "notes" };
const hospital: Known = { company: "Helio Health", relation: "past", about: "Private hospital group", work: "Two sessions for ward managers", evidenceType: "document" };
const bank: Known = { company: "Copperleaf Bank", relation: "example", about: "Private bank for small businesses", work: null, evidenceType: "suggested" };
const list = [burgers, snacks, hospital, bank];
const offer = "Runs half day training for store managers";
const profile = [{ line: 1, text: "Food service brands with 50 or more outlets" }, { line: 2, text: "Private hospitals" }];

const cafe: ClientMatchVars["leads"][number] = { id: "1", company: "Mosaic Coffee", does: "Specialty coffee cafes. Mosaic Coffee runs 60 cafes in 4 cities.", industry: "Cafes", size: "60 cafes", place: "Pune, India", news: "Mosaic Coffee plans to open 40 cafes in 2027." };
const reply = (o: Partial<MatchReply>): MatchReply => ({ id: "1", client: "Acme Burgers", also: [], strength: "close", profileLine: null, because: "Both run food outlets with a manager in each one, so the store manager training fits here too.", ...o });
const check = (o: Partial<MatchReply>, lead = cafe, clients = list) => checkMatch(reply(o), lead, clients, { profile, offer });

describe("The sentence that says why a lead suits the user", () => {
  it("says how each client stands to the user from the list, not from the model", () => {
    expect(standing([burgers])).toBe("You work with Acme Burgers now.");
    expect(standing([snacks])).toBe("You are in talks with Zesty Foods.");
    expect(standing([hospital])).toBe("You worked with Helio Health before.");
    expect(standing([bank])).toBe("You have Copperleaf Bank on your list as an example.");
    expect(standing([{ ...bank, evidenceType: "user" }])).toBe("You named Copperleaf Bank as an example.");
    expect(standing([burgers, snacks, hospital])).toBe("You work with Acme Burgers now, are in talks with Zesty Foods and worked with Helio Health before.");
  });

  it("names the client as it is spelled on the list, with its relation from the list", () => {
    const m = check({ client: "ACME BURGERS PVT. LTD." });
    expect(m).toMatchObject({ client: "Acme Burgers", relation: "current", strength: "close" });
    expect(m.why).toBe("You work with Acme Burgers now. Both run food outlets with a manager in each one, so the store manager training fits here too.");
  });

  it("names up to two more clients from the same field, and only for a close match", () => {
    const because = "This is another food company: it runs 60 cafes, so the store manager training fits its teams.";
    expect(check({ also: ["Zesty Foods", "Unknown Co"], because }).why).toMatch(/^You work with Acme Burgers now and are in talks with Zesty Foods\. This is another food company/);
    expect(check({ also: ["Zesty Foods"], because, strength: "partial" }).why).toMatch(/^You work with Acme Burgers now\. /);
    // "Both" would be wrong after three names.
    expect(check({ also: ["Zesty Foods"] }).why).toMatch(/^You work with Acme Burgers now\. Both run/);
  });

  it("writes a plain sentence itself when the model's may not be shown", () => {
    const plain = "You work with Acme Burgers now (quick service restaurant chain). Mosaic Coffee is in a similar line: specialty coffee cafes.";
    for (const because of [
      null,
      "It fits.",
      "Both run food outlets, and it has 900 cafes with a manager in each one.",
      "Both run hundreds of food outlets with a manager in each one of them.",
      "They have a similar company profile and serve food to busy people in cities.",
      "It is an excellent fit for the store manager training that you run there.",
      "Like Helio Health, it runs many sites with a manager in each one of them.",
    ]) {
      expect(check({ because }).why, String(because)).toBe(plain);
    }
  });

  it("never claims work with a company the user is only in talks with", () => {
    const crisps = { ...cafe, company: "Crispwell", does: "Makes potato crisps. Crispwell sells crisps through small shops." };
    const said = check({ client: "Zesty Foods", because: "Both sell snacks through small shops, so the training you ran there suits this team too." }, crisps);
    expect(said.why).toBe("You are in talks with Zesty Foods (packaged snack company). Crispwell is in a similar line: makes potato crisps.");
    const ok = check({ client: "Zesty Foods", because: "Both sell snacks through small shops, so the training you are discussing suits this team too." }, crisps);
    expect(ok.why).toContain("the training you are discussing suits this team too.");
  });

  it("has no dashes or exclamation marks and stays within the word limit", () => {
    const m = check({ because: "Both run food outlets \u2014 with a manager in each one \u2013 so the training fits here!" });
    expect(m.why).not.toMatch(/[\u2013\u2014!]| - /);
    const long = `Both run food outlets with a manager in each one ${"and more people in each of them ".repeat(8)}`;
    for (const x of [m, check({ because: long }), check({ because: null }, { ...cafe, does: "word ".repeat(90) })]) expect(wordCount(x.why)).toBeLessThanOrEqual(WHY_MAX_WORDS);
  });

  it("says so when no client is close, and gives the line of the profile the lead fits", () => {
    const none = { client: null, strength: "none" as const };
    expect(check({ ...none, profileLine: 1, because: "It fits because you want food service brands, and it runs 60 cafes." })).toEqual({
      why: "None of your clients is close to this one. It fits because you want food service brands, and it runs 60 cafes.",
      client: null,
      relation: null,
      strength: "none",
    });
    expect(check({ ...none, profileLine: 1, because: "It fits because you want food service brands, and it runs 700 cafes." }).why).toBe(
      "None of your clients is close to this one. It fits because you want food service brands with 50 or more outlets.",
    );
    expect(check({ ...none, profileLine: 9, because: null }).why).toBe("None of your clients is close to this one. Its kind of business is not in your profile either.");
    expect(check({ ...none, profileLine: 1, because: null }, cafe, []).why).toBe("It fits because you want food service brands with 50 or more outlets.");
  });

  it("does not show a client that is not on the list", () => {
    const m = check({ client: "Nimbus Partners", because: "Both run food outlets with a manager in each one, as Nimbus Partners does." });
    expect(m.client).toBeNull();
    expect(m.why).not.toContain("Nimbus");
  });

  it("backs every figure, in digits or in words", () => {
    expect(figuresBacked("It runs nine hospitals with 1,400 beds.", "9 hospitals, 1400 beds")).toBe(true);
    expect(figuresBacked("It runs twelve hospitals.", "9 hospitals")).toBe(false);
    expect(figuresBacked("It has hundreds of shops.", "210 stores")).toBe(true);
    expect(figuresBacked("It has hundreds of shops.", "opened in 2027")).toBe(false);
  });
});

const described = { summary: "Mosaic Coffee runs 60 cafes in 4 cities.", industry: "Cafes", size: "60 cafes", place: "Pune, India", url: "https://mosaic.test" };
async function lead(userId: string, company: string, short: string, o: Partial<typeof s.leads.$inferInsert> = {}) {
  const [row] = await db
    .insert(s.leads)
    .values({ userId, company, reason: `${company} opened an office.`, companyCheckedAt: new Date(), companyProfile: { ...described, short, summary: `${company}: ${short}.` }, ...o })
    .returning();
  return row!.id;
}
const stored = async (id: string) => (await db.query.leads.findFirst({ where: eq(s.leads.id, id) }))!.clientMatch;
const asked = () => fixtureLog().filter((r) => r.step === "client_match");

async function withClients(email = "a@acme.test") {
  const u = await createUser(db, email);
  await addClient(db, u.id, { company: "Acme Burgers", relation: "current", about: "Quick service restaurant chain", work: "Training for store managers" });
  await addClient(db, u.id, { company: "Zesty Foods", relation: "talking", about: "Packaged snack company", work: null });
  return u;
}

describe("Comparing leads with the client list", () => {
  it("stores the match with the current key, and asks again only when the list changes", async () => {
    const u = await withClients();
    const id = await lead(u.id, "Mosaic Coffee", "Specialty coffee cafes");
    expect(await leadsToMatch(db, u.id)).toEqual([id]);
    expect(await matchWaiting(db, u.id)).toBe(1);
    expect(await stored(id)).toMatchObject({ client: "Acme Burgers", relation: "current", strength: "close", key: await matchKey(db, u.id) });
    expect(await leadsToMatch(db, u.id)).toEqual([]);

    expect((await userView(db, u.id)).undescribed).toBe(0);
    const [first] = await clientList(db, u.id);
    await removeClient(db, u.id, first!.id);
    expect((await userView(db, u.id)).undescribed).toBe(1); // the page asks for the comparison again
    expect(await leadsToMatch(db, u.id)).toEqual([id]);
    await matchWaiting(db, u.id);
    expect(await stored(id)).toMatchObject({ client: "Zesty Foods", relation: "talking" });
  });

  it("stores a headline for the news, and none for a lead without news", async () => {
    const u = await withClients();
    const news = await lead(u.id, "Mosaic Coffee", "Specialty coffee cafes", { reason: "On 4 December 2026, Mosaic Coffee opened 12 cafes in Pune.", reasonDate: "2026-12-04" });
    const guess = await lead(u.id, "Quiet Cafe", "Cafes", { reason: "Mosaic Coffee may need training for new managers." });
    const none = await lead(u.id, "Still Cafe", "Cafes", { reason: null });
    await matchWaiting(db, u.id);
    expect((await stored(news))!.headline).toBe("Opened 12 cafes in Pune");
    // A guess is never turned into a headline: it would read as news.
    expect((await stored(guess))!.headline).toBeNull();
    expect((await stored(none))!.headline).toBeNull();
  });

  it("adds a missing headline without comparing the lead again", async () => {
    const u = await withClients();
    const id = await lead(u.id, "Mosaic Coffee", "Specialty coffee cafes");
    const contacted = await lead(u.id, "Bluefin Cafes", "Cafes");
    await db.update(s.leads).set({ reason: "Mosaic Coffee opened 12 cafes in Pune." }).where(eq(s.leads.id, id));
    await db.update(s.leads).set({ outreachStatus: "sent" }).where(eq(s.leads.id, contacted));
    // As stored before there were headlines: a client the user may have acted on, which the stand-in would not choose.
    const before = { client: "Zesty Foods", relation: "talking" as const, strength: "partial" as const, why: "You are in talks with Zesty Foods.", key: await matchKey(db, u.id) };
    for (const l of [id, contacted]) await db.update(s.leads).set({ clientMatch: before }).where(eq(s.leads.id, l));
    expect((await userView(db, u.id)).undescribed).toBe(1);
    expect(await leadsToMatch(db, u.id)).toEqual([id]);
    expect(await matchWaiting(db, u.id)).toBe(1);
    expect(await stored(id)).toEqual({ ...before, headline: "Opened 12 cafes in Pune" });
    expect(await stored(contacted)).toEqual(before);
    expect(await leadsToMatch(db, u.id)).toEqual([]);
    expect((await userView(db, u.id)).undescribed).toBe(0);
  });

  it("leaves out rejected leads and ones nobody has looked up, and keeps a lead whose lookup found nothing", async () => {
    const u = await withClients();
    await lead(u.id, "Rejected Cafe", "Cafes", { outreachStatus: "rejected" });
    await lead(u.id, "New Cafe", "Cafes", { companyProfile: null, companyCheckedAt: null });
    const nothing = await lead(u.id, "Quiet Cafe", "Cafes", { companyProfile: null });
    expect(await leadsToMatch(db, u.id)).toEqual([nothing]);
  });

  it("names the profile line when there is no client list, and does nothing without either", async () => {
    const u = await createUser(db, "b@acme.test");
    const id = await lead(u.id, "Lotus Hospitals", "Chain of hospitals");
    expect(await leadsToMatch(db, u.id)).toEqual([]);
    const guess = { type: "guess" as const };
    await db.insert(s.icpVersions).values({ userId: u.id, version: 1, isCurrent: true, source: "setup", sections: { whoWeSellTo: [{ text: "Private hospitals in the south", evidence: guess }], moreLikeThis: [], whyNowSignals: [], whoToContact: [], exclusions: [], fitScoreRule: [] } });
    await matchWaiting(db, u.id);
    expect(await stored(id)).toMatchObject({ client: null, strength: "none", why: "It fits because you want private hospitals in the south." });
  });

  it("asks once more about a lead the model skipped, then leaves it for the next job", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const u = await withClients();
    const [a, b] = [await lead(u.id, "Mosaic Coffee", "Coffee cafes"), await lead(u.id, "Crispwell", "Packaged snack maker")];
    setFixtureHandler("client_match", (req) => {
      const v = readInput<ClientMatchVars>(req.user);
      return { json: { matches: v.leads.filter((l) => l.company !== "Crispwell").map((l) => ({ id: l.id, client: "Acme Burgers", also: [], strength: "close", profileLine: null, because: "Both sell food at counters with a manager in each shop." })) } };
    });
    expect(await matchLeads(db, u.id, [a, b])).toBe(1);
    expect(asked()).toHaveLength(2);
    expect(readInput<ClientMatchVars>(asked()[1]!.user).leads.map((l) => l.company)).toEqual(["Crispwell"]);
    expect((await stored(a))!.why).toContain("Both sell food at counters");
    expect(await stored(b)).toBeNull();
    setFixtureHandler("client_match", () => ({ text: "no idea" }));
    expect(await matchLeads(db, u.id, [b])).toBe(0);
    expect(await leadsToMatch(db, u.id)).toEqual([b]);
  });

  it("stops at the day's limit, shared with the company lookups", async () => {
    const u = await withClients();
    const id = await lead(u.id, "Mosaic Coffee", "Coffee cafes");
    await db.insert(s.llmCalls).values([
      { userId: u.id, step: "client_match", model: "m", promptVersion: "v", costUsd: 0.5 },
      { userId: u.id, step: "company_profile", model: "m", promptVersion: "v", costUsd: 0.5 },
    ]);
    expect(await leadsToMatch(db, u.id)).toEqual([]);
    await db.update(s.llmCalls).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) });
    expect(await leadsToMatch(db, u.id)).toEqual([id]);
  });

  it("reads and writes only the user's own leads and clients", async () => {
    const [u, other] = [await withClients(), await createUser(db, "c@other.test")];
    const id = await lead(u.id, "Mosaic Coffee", "Coffee cafes");
    expect(await leadsToMatch(db, other.id, 20, [id])).toEqual([]);
    expect(await matchLeads(db, other.id, [id])).toBe(0);
    await compareLeads(db, other.id, [id], { readPage: fixturePageText, waitMs: 0 });
    expect(await stored(id)).toBeNull();
    expect(asked()).toHaveLength(0);
  });

  it("describes and compares a new lead in one go, and only once when two jobs ask", async () => {
    const u = await withClients();
    const id = await lead(u.id, "Copperleaf Bank", "", { companyProfile: null, companyCheckedAt: null, domain: "copperleaf.test", website: "https://copperleaf.test" });
    const go = () => compareLeads(db, u.id, [id], { readPage: fixturePageText });
    await Promise.all([go(), go()]);
    expect(fixtureLog().filter((r) => r.step === "company_profile")).toHaveLength(1);
    expect(asked()).toHaveLength(1);
    expect((await stored(id))!.why).toBeTruthy();
  });
});
