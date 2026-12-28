import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixturePageText, type PageReader } from "@/lib/links";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { readInput } from "@/lib/llm";
import { checkCompany, claimCompanies, companiesWaiting, COMPANIES_AT_ONCE, companyMoneySpent, COMPANY_USD_PER_DAY, describeCompanies, describeCompany } from "@/lib/services/company-profile";
import { createUser, testDb } from "../helpers";

let db: Db;
let userId: string;
beforeEach(async () => {
  db = await testDb();
  userId = (await createUser(db, "a@acme.test")).id;
  fixtureLog().length = 0;
});
afterEach(() => {
  setFixtureHandler("company_profile", undefined);
  vi.restoreAllMocks();
});

const page = { url: "https://acme.test/about", text: "Acme Burgers runs 1,200 restaurants in 14 cities, from its head office in Pune, India." };
const said = { short: "Quick service restaurants", summary: "Acme Burgers runs 1,200 restaurants. It works in 14 cities.", industry: "Restaurants", size: "1,200 restaurants", place: "Pune, India", url: page.url, reasonKind: null };

describe("What may be said about a company", () => {
  it("keeps what the source prints, with the page it came from", () => {
    expect(checkCompany(said, [page], "Acme Burgers")).toEqual({ short: "Quick service restaurants", summary: said.summary, industry: "Restaurants", size: "1,200 restaurants", place: "Pune, India", url: page.url });
  });

  it("drops sentences, sizes and short lines with a figure that is not printed", () => {
    const got = checkCompany({ ...said, summary: "Acme Burgers serves 9 million people a year. It works in 14 cities.", size: "900 restaurants", short: "Runs 900 restaurants" }, [page], "Acme Burgers")!;
    expect(got.summary).toBe("Acme Burgers works in 14 cities.");
    expect(got.size).toBeNull();
    expect(got.short).toBe("Restaurants");
    expect(checkCompany({ ...said, summary: "It has 900 restaurants." }, [page], "Acme Burgers")).toBeNull();
  });

  it("does not cut the text at an exclamation mark in a name", () => {
    const summary = "Zing! Noodles runs noodle bars in India, alongside Zing! Kitchens and two other brands.";
    expect(checkCompany({ ...said, summary }, [page], "Zing! Noodles")!.summary).toBe(summary);
  });

  it("drops a place that is not printed, a size without a figure, and a link that was not read", () => {
    const got = checkCompany({ ...said, place: "Mumbai, India", size: "Large", url: "https://elsewhere.test" }, [page], "Acme Burgers")!;
    expect(got).toMatchObject({ place: null, size: null, url: page.url });
    // Part of a longer word is not the place.
    expect(checkCompany({ ...said, place: "Pun, India" }, [page], "Acme Burgers")!.place).toBeNull();
  });

  it("writes no dashes, and nothing without a source", () => {
    expect(checkCompany({ ...said, summary: "Acme Burgers runs restaurants \u2014 in 14 cities." }, [page], "Acme Burgers")!.summary).toBe("Acme Burgers runs restaurants, in 14 cities.");
    expect(checkCompany(said, [], "Acme Burgers")).toBeNull();
  });
});

const add = async (company = "Helio Health", o: Partial<typeof s.leads.$inferInsert> = {}, owner = userId) =>
  (await db.insert(s.leads).values({ userId: owner, company, domain: "helio-health.test", website: "https://helio-health.test", reason: "It raised money.", ...o }).returning())[0]!.id;
const get = async (id: string) => (await db.query.leads.findFirst({ where: eq(s.leads.id, id) }))!;
const lookups = () => fixtureLog().filter((r) => r.step === "company_profile");
const deps = { readPage: fixturePageText };
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

describe("Looking up a lead's company", () => {
  it("reads the company's own site, and searches the web when the site cannot be read", async () => {
    const id = await add();
    await describeCompany(db, userId, id, deps);
    expect((await get(id)).companyProfile).toMatchObject({ short: "Runs diagnostic centres in Karnataka", size: "400 staff", place: "Pune, India" });
    expect(lookups()[0]!.webSearch).toBeUndefined();

    const closed: PageReader = async () => null;
    const other = await add("Ridgeline Learning", { domain: "ridgeline.test", website: "https://ridgeline.test" });
    await describeCompany(db, userId, other, { readPage: closed });
    expect((await get(other)).companyProfile).toMatchObject({ size: null, place: null, url: "https://news.example.test/profile" });
    expect(lookups().at(-1)!.webSearch?.maxUses).toBe(2);
  });

  it("clears a comparison that was made before the company was known", async () => {
    const id = await add("Helio Health", { clientMatch: { why: "w", client: null, relation: null, strength: "none", key: "k" } });
    await describeCompany(db, userId, id, deps);
    expect((await get(id)).clientMatch).toBeNull();
  });

  it("records a lookup that found nothing, and tries again after a week", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setFixtureHandler("company_profile", () => ({ text: "nothing" }));
    const id = await add();
    await describeCompany(db, userId, id, deps);
    expect(await get(id)).toMatchObject({ companyProfile: null, companyRequestedAt: null });
    expect((await get(id)).companyCheckedAt).toBeTruthy();
    expect(await claimCompanies(db, userId)).toEqual([]);
    expect(await companiesWaiting(db, userId)).toBe(false);
    await db.update(s.leads).set({ companyCheckedAt: daysAgo(8) });
    expect(await companiesWaiting(db, userId)).toBe(true);
    expect(await claimCompanies(db, userId)).toEqual([id]);
  });

  it("gives each lead to one job, and takes back a claim from a job that died", async () => {
    const ids = [await add("A"), await add("B"), await add("C")];
    const [one, two] = await Promise.all([claimCompanies(db, userId), claimCompanies(db, userId)]);
    expect([...one, ...two].sort()).toEqual(ids.sort());
    expect(await claimCompanies(db, userId)).toEqual([]);
    await db.update(s.leads).set({ companyRequestedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(s.leads.id, ids[0]!));
    expect(await claimCompanies(db, userId)).toEqual([ids[0]]);
  });

  it("claims the newest twenty, or only the leads it is given, and never a rejected one", async () => {
    await add("Rejected", { outreachStatus: "rejected" });
    const old = await add("Old", { createdAt: daysAgo(30) });
    for (let i = 0; i < COMPANIES_AT_ONCE; i++) await add(`New ${i}`);
    expect(await claimCompanies(db, userId, new Date(), [old])).toEqual([old]);
    await db.update(s.leads).set({ companyRequestedAt: null });
    const next = await claimCompanies(db, userId);
    expect(next).toHaveLength(COMPANIES_AT_ONCE);
    expect(next).not.toContain(old);
    expect(await claimCompanies(db, userId, new Date(), [])).toEqual([]);
  });

  it("stops for the day at the limit, counting only this user and the last 24 hours", async () => {
    const id = await add();
    const other = (await createUser(db, "b@other.test")).id;
    const spend = (owner: string, costUsd: number, createdAt = new Date()) => db.insert(s.llmCalls).values({ userId: owner, step: "company_profile", model: "m", promptVersion: "v", costUsd, createdAt });
    await spend(other, 5);
    await spend(userId, 5, daysAgo(2));
    await db.insert(s.llmCalls).values({ userId, step: "draft_writer", model: "m", promptVersion: "v", costUsd: 5 });
    expect(await companyMoneySpent(db, userId)).toBe(false);
    await spend(userId, COMPANY_USD_PER_DAY);
    expect(await companyMoneySpent(db, userId)).toBe(true);
    expect(await claimCompanies(db, userId)).toEqual([]);
    expect((await get(id)).companyRequestedAt).toBeNull();
  });

  it("never reads, claims or changes another user's lead", async () => {
    const id = await add();
    const other = (await createUser(db, "b@other.test")).id;
    expect(await claimCompanies(db, other)).toEqual([]);
    expect(await claimCompanies(db, other, new Date(), [id])).toEqual([]);
    expect(await companiesWaiting(db, other)).toBe(false);
    expect(await describeCompany(db, other, id, deps)).toBeNull();
    expect(await get(id)).toMatchObject({ companyProfile: null, companyCheckedAt: null });
    expect(lookups()).toHaveLength(0);
  });

  it("one lookup that breaks does not stop the others", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ids = [await add("Broken"), await add("Copperleaf Bank"), await add("KiteKart")];
    let reads = 0;
    const readPage: PageReader = async (url) => {
      if (reads++ === 0) throw new Error("no");
      return fixturePageText(url);
    };
    await describeCompanies(db, userId, ids, { readPage });
    const rows = await Promise.all(ids.map(get));
    expect(rows.filter((l) => l.companyProfile)).toHaveLength(2);
  });

  it("passes the page as data, with the address it was read from", async () => {
    await describeCompany(db, userId, await add(), deps);
    const v = readInput<{ pages: { url: string; text: string }[] }>(lookups()[0]!.user);
    expect(v.pages[0]).toMatchObject({ url: "https://helio-health.test" });
  });
});
