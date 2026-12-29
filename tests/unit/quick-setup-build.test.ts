import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { pageText, type PageReader } from "@/lib/links";
import { fixtureGoogle } from "@/lib/google/fixture";
import type { GoogleApi } from "@/lib/google";
import { setTransport } from "@/lib/llm";
import { fixtureLog, readInput, setFixtureDelay, setFixtureHandler } from "@/lib/llm/fixture";
import { addClient, removeClient, updateClient } from "@/lib/services/clients";
import { checkFindings, FindingsReply, keyOf, ownCompany, tidy } from "@/lib/services/document-findings";
import { addTextDocument, needsSetup, requestBuild, saveInputs, saveProfile, setupView } from "@/lib/services/quick-setup";
import { buildSetup, readDocument } from "@/lib/services/quick-setup-build";
import { plausibleDomain } from "@/lib/services/quick-setup-merge";
import { addPdfPart } from "@/lib/services/setup-upload";
import { getCurrentIcp } from "@/db/queries/scoped";
import { saveIcp } from "@/lib/services/icp";
import { confirmedNotes, getVoiceProfile } from "@/lib/services/voice";
import type { BuildStep } from "@/lib/types";
import type { BuildProfileVars } from "@/prompts/build-profile";
import type { ReadDocumentVars } from "@/prompts/read-document";
import { connectedUser, createUser, testDb } from "../helpers";

const NOTES = "we work with Acme Burgers now, are talking to Copperleaf, did Helio Health last year";
const noPage: PageReader = async () => null;

let db: Db;
let me: string;
const errors: string[] = [];

beforeEach(async () => {
  db = await testDb();
  me = (await createUser(db, "maya@halden.test")).id;
  fixtureLog().length = 0;
  vi.spyOn(console, "error").mockImplementation((...a) => void errors.push(a.join(" ")));
});
afterEach(() => {
  for (const step of ["read_document", "build_profile"]) {
    setFixtureHandler(step, undefined);
    setFixtureDelay(step, 0);
  }
  setTransport(undefined);
  errors.length = 0;
  vi.restoreAllMocks();
});

const inputs = (v: Partial<Parameters<typeof saveInputs>[2]> = {}) => saveInputs(db, me, { company: "Halden Learning", website: null, notes: null, useEmail: false, ...v });
const build = async (o: { readPage?: PageReader; google?: GoogleApi; user?: string } = {}) => {
  const user = o.user ?? me;
  await requestBuild(db, user);
  await buildSetup(db, user, { google: o.google ?? fixtureGoogle(), readPage: o.readPage ?? noPage });
  return setupView(db, user);
};
const addText = (name: string, text: string, user = me) => addTextDocument(db, user, { name, kind: "word", sizeBytes: 100, text });
const documentRow = (id: string) => db.query.setupDocuments.findFirst({ where: eq(s.setupDocuments.id, id) });
const brief = (v: Awaited<ReturnType<typeof setupView>>) => v.clients.map((c) => [c.company, c.relation, c.evidence.type]);

const PROPOSAL = "Proposal\nPrepared for Hotel Aster by Halden Learning\nWe run leadership programmes for first time managers.\nClient: Acme Burgers for a manager programme in 85 outlets\nPast clients: Copperleaf Bank\nHead of HR signs.";

describe("Checking what the model read", () => {
  const own = ownCompany({ company: "Halden Learning Pvt. Ltd.", website: "https://www.haldenlearning.test", email: "maya@halden.test" });
  const check = (raw: unknown, text: string | null) => checkFindings(FindingsReply.parse(raw), { text, own, fallback: "Document" });
  const company = (name: string, more: object = {}) => ({ name, about: null, relation: "current", work: null, quote: null, ...more });

  it("drops companies that are not in the text, the user's own company and template blanks", () => {
    const text = "Halden Learning proposal for Hotel Aster. Client: [Client name]. ACME   Burgers Pvt Ltd is a client, as is Caf\u00e9 Noir. Example: ABC Ltd.";
    const f = check({ what: "Proposal", companies: [company("Hotel Aster"), company("Acme Burgers"), company("Cafe Noir"), company("Halden Learning"), company("Halden"), company("Evil Corp"), company("[Client name]"), company("ABC Ltd"), company("Client A"), company("")] }, text);
    expect(f.companies.map((c) => c.name)).toEqual(["Hotel Aster", "Acme Burgers", "Cafe Noir"]);
  });

  it("keeps a quote only when it is printed, whatever its case, spaces and quote marks", () => {
    const text = "\u201cSupervisors now ask\n for  feedback,\u201d says Acme Burgers. Hotel Aster signed on 4 May.";
    const quote = (q: string) => check({ companies: [company("Acme Burgers", { quote: q })] }, text).companies[0]!.quote;
    expect(quote('"supervisors now ask for feedback"')).toBe("supervisors now ask for feedback");
    expect(quote("Supervisors never ask for feedback")).toBeNull();
    expect(quote("...")).toBeNull();
  });

  it("drops lines with a figure the text does not have, joins doubles, and removes long dashes", () => {
    const text = "Acme Burgers: 120 managers in 85 outlets, opening three hotels. We sell to chains with 200\u20132,000 staff.";
    const f = check(
      {
        what: "Proposal \u2014 burgers",
        companies: [company("Acme Burgers", { relation: "talking", about: "Burger chain with 85 outlets" }), company("ACME Burgers Ltd", { work: "Trained 500 managers" }), company("Acme Burgers", { relation: "past", work: "Opening 3 hotels" })],
        offer: "Trains 9,000 people a year.",
        sellsTo: ["Chains with 200\u20132,000 staff", "Chains with 200\u20132,000 staff", "Over 40 cities", "null"],
      },
      text,
    );
    expect(f).toMatchObject({ what: "Proposal, burgers", offer: null, sellsTo: ["Chains with 200 to 2,000 staff"] });
    expect(f.companies).toEqual([{ name: "ACME Burgers Ltd", relation: "current", about: "Burger chain with 85 outlets", work: "Opening 3 hotels", quote: null }]);
  });

  it("treats a relation it does not know as an example, and survives a sloppy reply", () => {
    const f = check({ companies: [company("Acme Burgers", { relation: "client", about: 5 })], sellsTo: "chains", contacts: [null, "Head of HR"] }, "Acme Burgers, Head of HR");
    expect(f.companies[0]).toMatchObject({ relation: "example", about: null });
    expect(f).toMatchObject({ what: "Document", sellsTo: [], contacts: ["Head of HR"] });
  });

  it("compares names the way people write them", () => {
    expect(keyOf("Levi's Stores Pvt Ltd")).toBe(keyOf("Levis Stores"));
    expect(keyOf("\u0905\u0930\u0935\u093f\u0902\u0926")).toBeTruthy();
    expect(tidy("a \u2014 b, 5\u201310, top\u2013down")).toBe("a, b, 5 to 10, top-down");
    expect(plausibleDomain("Copperleaf Bank", "https://www.copperleaf.example/about")).toBe("copperleaf.example");
    expect(plausibleDomain("Copperleaf Bank", "bestbankdeals.example")).toBe(null);
  });
});

describe("Reading a document", () => {
  it("reads it once, stores what was found and drops a PDF's bytes", async () => {
    await inputs();
    const words = ["Prepared for Hotel Aster by Halden Learning", "Client: Acme Burgers for a manager programme"].map((l) => `BT (${l}) Tj ET`).join("\n");
    const bytes = new Uint8Array(Buffer.from(`%PDF-1.4\n<</Type /Page>>\nstream\n${words}\nendstream`));
    const id = crypto.randomUUID();
    await addPdfPart(db, me, { id, name: "Proposal to Hotel Aster.pdf", size: bytes.length, offset: 0, bytes });
    await Promise.all([readDocument(db, me, id), readDocument(db, me, id)]);
    const doc = await documentRow(id);
    expect(doc).toMatchObject({ status: "read", error: null, data: null });
    expect(doc!.found!.companies.map((c) => [c.name, c.relation])).toEqual([["Hotel Aster", "talking"], ["Acme Burgers", "current"]]);
    // One model request, with the file attached and its text left to the provider.
    const sent = fixtureLog().filter((r) => r.step === "read_document");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.documents![0]).toMatchObject({ name: "Proposal to Hotel Aster.pdf", mediaType: "application/pdf" });
    expect(readInput<ReadDocumentVars>(sent[0]!.user)).toMatchObject({ userCompany: "Halden Learning", text: null });
  });

  it("without a model, still takes a company from the name of a PDF it cannot decode", async () => {
    const id = crypto.randomUUID();
    const bytes = new Uint8Array(Buffer.from("%PDF-1.4\nstream\n<0041> Tj\nendstream"));
    await addPdfPart(db, me, { id, name: "Proposal_to_Aster.pdf", size: bytes.length, offset: 0, bytes });
    await readDocument(db, me, id);
    expect((await documentRow(id))!.found!.companies.map((c) => [c.name, c.relation])).toEqual([["Aster", "talking"]]);
  });

  it("never reads another user's document", async () => {
    const id = await addText("Proposal.docx", PROPOSAL);
    const other = (await createUser(db, "someone@else.test")).id;
    await readDocument(db, other, id);
    expect(await documentRow(id)).toMatchObject({ status: "ready", found: null });
    expect(fixtureLog()).toHaveLength(0);
  });

  it("keeps the file when the model did not answer, so the next build tries it again", async () => {
    await inputs();
    const id = await addText("Proposal.docx", PROPOSAL);
    setFixtureHandler("read_document", () => {
      throw new Error("OpenRouter 503: upstream is down");
    });
    await readDocument(db, me, id);
    expect(await documentRow(id)).toMatchObject({ status: "failed", error: "The AI did not answer. Try again in a minute." });
    expect(errors.join()).toContain("503");
    // Adding it again would start another read; asking twice does not.
    await readDocument(db, me, id);
    expect((await documentRow(id))!.status).toBe("failed");
    setFixtureHandler("read_document", undefined);
    const v = await build();
    expect(v.documents[0]).toMatchObject({ status: "read", error: null });
    expect(v.status).toBe("ready");
  });

  it("says what to do about a PDF with too many pages, no words, or damage, and does not keep it", async () => {
    const add = async (name: string, body: string) => {
      const bytes = new Uint8Array(Buffer.from(`%PDF-1.4\n${body}`));
      const id = crypto.randomUUID();
      await addPdfPart(db, me, { id, name, size: bytes.length, offset: 0, bytes });
      await readDocument(db, me, id);
      return documentRow(id);
    };
    expect(await add("book.pdf", "<</Type /Page>>\n".repeat(240))).toMatchObject({ status: "failed", data: null, error: "book.pdf has 240 pages. The app reads up to 100. Save the pages that matter as a smaller PDF and add that." });
    setFixtureHandler("read_document", () => ({ json: { what: "Empty" }, documentText: "" }));
    expect((await add("scan.pdf", "x"))!.error).toBe("scan.pdf has no words the app can read. Add a copy with text in it, or type what it says in the notes.");
    setFixtureHandler("read_document", () => {
      throw new Error('OpenRouter 400: {"error":{"message":"Failed to parse the file"}}');
    });
    expect(await add("bad.pdf", "x")).toMatchObject({ status: "failed", data: null, error: "bad.pdf could not be opened. Open it on your computer, print it to a new PDF and add that one." });
    // Neither the log nor the call record holds a file's name or words.
    expect(errors.join()).not.toMatch(/book\.pdf|scan\.pdf|bad\.pdf/);
  });
});

describe("Building the list and profile", () => {
  it("gives exactly the three companies in the user's notes, with the right relations", async () => {
    await inputs({ notes: NOTES });
    const v = await build();
    expect(v.status).toBe("ready");
    expect(brief(v)).toEqual([["Acme Burgers", "current", "notes"], ["Copperleaf", "talking", "notes"], ["Helio Health", "past", "notes"]]);
    expect(v.clients[0]!.evidence.note).toContain("work with Acme Burgers");
    expect(v.profile!.saved).toBe(false);
    const first = v.profile!.sections.whoWeSellTo[0]!;
    expect(first.evidence).toMatchObject({ type: "client", ref: v.clients[0]!.id, label: "Acme Burgers" });
  });

  it("merges the same company from several places: notes over documents over email", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await saveInputs(db, user.id, { company: "Halden Learning", website: null, notes: null, useEmail: true });
    await requestBuild(db, user.id);
    await buildSetup(db, user.id, { google, readPage: noPage });
    const before = await setupView(db, user.id);
    const fromEmail = before.clients.filter((c) => c.evidence.url);
    expect(fromEmail.length).toBeGreaterThan(2);
    expect(before.progress.find((p) => p.key === "email")).toMatchObject({ state: "done", detail: `Found ${fromEmail.length} companies` });
    const [a, b] = fromEmail;

    await saveInputs(db, user.id, { company: "Halden Learning", website: null, notes: `Past clients: ${a!.company}`, useEmail: true });
    await addText("list.docx", `Client list of Halden Learning\nWe are talking to ${a!.company}\nPast clients: ${b!.company}\nClient: Bluepeak Coffee`, user.id);
    await requestBuild(db, user.id);
    await buildSetup(db, user.id, { google, readPage: noPage });
    const after = await setupView(db, user.id);
    const find = (name: string) => after.clients.filter((c) => keyOf(c.company) === keyOf(name));
    // Still the row from the email scan, with its link, now standing as the user said.
    expect(find(a!.company)).toHaveLength(1);
    expect(find(a!.company)[0]).toMatchObject({ relation: "past", evidence: { type: a!.evidence.type, url: a!.evidence.url } });
    expect(find(b!.company)[0]).toMatchObject({ relation: "past" });
    expect(find("Bluepeak Coffee")[0]).toMatchObject({ relation: "current", evidence: { type: "document" } });
  });

  it("takes two names as one company only when the model says so and the names agree", async () => {
    await inputs({ notes: NOTES });
    await addText("list.docx", "Our work\nPast clients: Copperleaf Bank\nClient: Bluepeak Coffee for barista training\nmore words here");
    const real = (req: { user: string }) => readInput<BuildProfileVars>(req.user);
    setFixtureHandler("build_profile", (req) => {
      const id = (name: string) => real(req).clients.find((c) => c.company === name)!.id;
      return {
        json: {
          sections: { whoWeSellTo: [{ text: "Food chains", from: "Acme Burgers" }], whoToContact: [{ title: "Head of HR", from: "guess" }] },
          clients: [{ id: id("Copperleaf"), sameAs: id("Copperleaf Bank") }, { id: id("Helio Health"), sameAs: id("Acme Burgers") }],
        },
      };
    });
    const v = await build();
    expect(brief(v)).toEqual([["Acme Burgers", "current", "notes"], ["Bluepeak Coffee", "current", "document"], ["Copperleaf Bank", "talking", "notes"], ["Helio Health", "past", "notes"]]);
  });

  it("suggests well known companies only when there are fewer than 3 real ones, up to 5 in all", async () => {
    await inputs({ notes: "We work with Acme Burgers now" });
    const v = await build();
    expect(v.clients).toHaveLength(5);
    const suggested = v.clients.filter((c) => c.evidence.type === "suggested");
    expect(suggested).toHaveLength(4);
    for (const c of suggested) expect(c).toMatchObject({ relation: "example", nameable: false, work: null });
    expect(suggested[0]!.evidence.note).toBeTruthy();
    expect(v.progress.at(-1)).toMatchObject({ state: "done", detail: "5 companies on the list, 4 of them suggested" });
    // No profile line rests on a company the app made a guess at.
    const ids = new Set(suggested.map((c) => c.id));
    expect(v.profile!.sections.whoWeSellTo.some((l) => ids.has(l.evidence.ref ?? ""))).toBe(false);

    await inputs({ notes: NOTES });
    expect((await build()).clients.some((c) => c.evidence.type === "suggested")).toBe(false);
  });

  it("leaves edited and removed companies as they are when the list is built again", async () => {
    await inputs({ notes: NOTES });
    await addText("list.docx", "Our clients\nClient: Bluepeak Coffee for barista training\nPast clients: Tidewater Retail");
    const first = await build();
    const row = (name: string) => first.clients.find((c) => c.company === name)!;
    await updateClient(db, me, row("Acme Burgers").id, { company: "Acme Burgers", domain: null, relation: "past", about: "Burgers, my words", work: null });
    await removeClient(db, me, row("Copperleaf").id);
    await addClient(db, me, { company: "Helio Homes", domain: null, relation: "current", about: null, work: null });

    // Tidewater was only in the document, which the user takes out.
    await db.delete(s.setupDocuments).where(eq(s.setupDocuments.userId, me));
    await inputs({ notes: `${NOTES}. Client: Bluepeak Coffee` });
    const again = await build();
    expect(brief(again)).toEqual([["Helio Homes", "current", "user"], ["Bluepeak Coffee", "current", "notes"], ["Acme Burgers", "past", "notes"], ["Helio Health", "past", "notes"]]);
    expect(again.clients.find((c) => c.company === "Acme Burgers")).toMatchObject({ id: row("Acme Burgers").id, about: "Burgers, my words" });
    // A company that was found again keeps its row, so a saved profile that points at it still does.
    expect(again.clients.find((c) => c.company === "Bluepeak Coffee")!.id).toBe(row("Bluepeak Coffee").id);
    const removed = await db.query.clients.findFirst({ where: and(eq(s.clients.userId, me), eq(s.clients.company, "Copperleaf")) });
    expect(removed).toMatchObject({ kept: false });
    // The removed company is not used for the profile either.
    const vars = readInput<BuildProfileVars>(fixtureLog().filter((r) => r.step === "build_profile").at(-1)!.user);
    expect(vars.clients.map((c) => c.company)).not.toContain("Copperleaf");
    expect(vars.leaveOut).toEqual(["Copperleaf"]);
  });

  it("keeps the companies of a source that could not be read this time", async () => {
    await inputs({ notes: NOTES });
    expect(brief(await build())).toHaveLength(3);
    await addText("list.docx", "Our clients\nClient: Bluepeak Coffee for barista training");
    setFixtureHandler("read_document", (req) => {
      if (readInput<ReadDocumentVars>(req.user).source === "notes") throw new Error("OpenRouter 503: busy");
      return { json: { what: "List", companies: [{ name: "Bluepeak Coffee", relation: "current", quote: "Client: Bluepeak Coffee" }] } };
    });
    const v = await build();
    expect(v.status).toBe("ready");
    expect(v.progress.find((p) => p.key === "notes")).toMatchObject({ state: "failed" });
    expect(v.clients.map((c) => c.company).sort()).toEqual(["Acme Burgers", "Bluepeak Coffee", "Copperleaf", "Helio Health"]);
  });

  it("keeps the lines and the offer the user wrote when the list is built again", async () => {
    await inputs({ notes: NOTES });
    const first = await build();
    const mine = { type: "answer" as const, label: "Added by you" };
    const sections = first.profile!.sections;
    await saveProfile(db, me, {
      ...sections,
      whoWeSellTo: [...sections.whoWeSellTo, { text: "Dark kitchens in Pune", evidence: mine }],
      whoToContact: [{ text: "COO", title: "COO", subPersona: "COO", caresAbout: "fewer complaints", evidence: mine }],
      exclusions: [{ text: "Franchisees of Acme", evidence: mine }],
      offer: "My own offer.",
      senderName: "Maya",
    });
    await addText("list.docx", "Our clients\nClient: Bluepeak Coffee for barista training");
    const v = await build();
    expect(v.profile!.saved).toBe(false);
    expect(v.profile!.sections.whoWeSellTo[0]!.text).toBe("Dark kitchens in Pune");
    expect(v.profile!.sections.whoWeSellTo.length).toBeGreaterThan(1);
    expect(v.profile!.sections.whoToContact[0]!.title).toBe("COO");
    expect(v.profile!.sections.exclusions[0]!.text).toBe("Franchisees of Acme");
    expect(v.offer).toBe("My own offer.");
    // Once more: nothing is there twice.
    const again = (await build()).profile!.sections;
    for (const lines of [again.whoWeSellTo, again.whoToContact, again.exclusions]) expect(new Set(lines.map((l) => l.text)).size).toBe(lines.length);
  });

  it("forgets the offer and the name the user emptied", async () => {
    await inputs({ notes: NOTES });
    const { sections } = (await build()).profile!;
    await saveProfile(db, me, { ...sections, offer: "Wrong sentence.", senderName: "Old Name" });
    expect(confirmedNotes((await getVoiceProfile(db, me))!.notes!).offer).toBe("Wrong sentence.");
    await saveProfile(db, me, { ...sections, offer: "", senderName: "" });
    expect(await setupView(db, me)).toMatchObject({ offer: null, senderName: null });
    expect(confirmedNotes((await getVoiceProfile(db, me))!.notes!).offer).toBeUndefined();
  });

  it("takes over the clients typed in the original setup, as examples, and never brings back a removed one", async () => {
    const line = (text: string) => ({ text, evidence: { type: "answer" as const, label: "Your answer" } });
    await saveIcp(db, me, {
      sections: { whoWeSellTo: [line("Chains")], moreLikeThis: [line("Acme Burgers"), line("Copperleaf Bank")], whyNowSignals: [], whoToContact: [], exclusions: [], fitScoreRule: [] },
      gapQuestions: [],
      source: "questionnaire",
    });
    const v = await setupView(db, me);
    expect(brief(v)).toEqual([["Acme Burgers", "example", "user"], ["Copperleaf Bank", "example", "user"]]);
    await removeClient(db, me, v.clients[1]!.id);
    await saveProfile(db, me, { whoWeSellTo: [line("Chains")], whyNowSignals: [], whoToContact: [{ ...line("COO"), title: "COO", subPersona: "COO", caresAbout: "cost" }], exclusions: [], offer: null, senderName: "Maya" });
    expect(brief(await setupView(db, me))).toEqual([["Acme Burgers", "example", "user"]]);
    expect((await getCurrentIcp(db, me))!.sections.moreLikeThis.map((l) => l.text)).toEqual(["Acme Burgers"]);
    // The notes say how the company stands to the user, which the original setup never asked.
    await inputs({ notes: NOTES });
    expect(brief(await build())).toContainEqual(["Acme Burgers", "current", "user"]);
  });

  it("keeps what is known about a client when the mailbox is read again, even if the build then fails", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    const run = async (notes: string | null) => {
      await saveInputs(db, user.id, { company: "Halden Learning", website: null, notes, useEmail: true });
      return build({ user: user.id, google });
    };
    const known = (await run(null)).clients.find((c) => c.evidence.url)!;
    const before = (await run(`Past clients: ${known.company}`)).clients.find((c) => c.id === known.id)!;
    expect(before.relation).toBe("past");
    await db.update(s.clients).set({ about: "Snack maker" }).where(eq(s.clients.id, known.id));
    setFixtureHandler("build_profile", () => {
      throw new Error("OpenRouter 502: down");
    });
    const failed = await run(null);
    expect(failed.status).toBe("failed");
    expect(failed.clients.find((c) => c.id === known.id)).toMatchObject({ company: known.company, relation: "past", about: "Snack maker" });
  });

  it("lets the user try again when the only file failed because the model was down", async () => {
    const id = await addText("Proposal.docx", PROPOSAL);
    setFixtureHandler("read_document", () => {
      throw new Error("OpenRouter 503: busy");
    });
    const v = await build();
    expect(v.status).toBe("failed");
    expect(v.documents).toMatchObject([{ id, status: "failed", again: true }]);
    setFixtureHandler("read_document", undefined);
    expect((await build()).documents).toMatchObject([{ id, status: "read", again: false }]);
  });

  it("opens the leads page once there is a list, before it is checked or searched with", async () => {
    expect(await needsSetup(db, me)).toBe(true);
    await inputs({ notes: NOTES });
    expect(await needsSetup(db, me)).toBe(true);
    await build();
    expect(await getCurrentIcp(db, me)).toBeUndefined();
    expect(await needsSetup(db, me)).toBe(false);
    // A company added by hand is a list too, and nobody else's list counts.
    const other = (await createUser(db, "ravi@acme.test")).id;
    expect(await needsSetup(db, other)).toBe(true);
    await addClient(db, other, { company: "Acme Burgers", relation: "current" });
    expect(await needsSetup(db, other)).toBe(false);
  });

  it("puts a new draft next to a saved profile until the user saves it", async () => {
    await inputs({ notes: NOTES });
    const v = await build();
    await saveProfile(db, me, { ...v.profile!.sections, offer: v.offer, senderName: null });
    expect((await setupView(db, me)).profile!.saved).toBe(true);
    const again = await build();
    expect(again.profile!.saved).toBe(false);
    const versions = await db.query.icpVersions.findMany({ where: eq(s.icpVersions.userId, me) });
    expect(versions.map((x) => [x.version, x.status, x.isCurrent, x.source]).sort()).toEqual([[0, "draft", false, "setup"], [1, "saved", true, "setup"]]);
  });

  it("checks the profile: made up references and figures become guesses, and notes about the input are left out", async () => {
    await inputs({ notes: NOTES });
    setFixtureHandler("build_profile", () => ({
      json: {
        sections: {
          whoWeSellTo: [
            { text: "Restaurant chains \u2014 many outlets", from: "Acme Burgers" },
            { text: "Chains with 900 outlets", from: "Acme Burgers" },
            { text: "Hospitals", from: "Imaginary Health" },
            { text: "Banks", from: "Your notes" },
            { text: "No size or place is stated in the input", from: "Your notes" },
            { text: "banks", from: "guess" },
          ],
          whyNowSignals: Array.from({ length: 9 }, (_, i) => ({ text: `Signal ${"abcdefghi"[i]}`, from: null })),
          whoToContact: [{ title: "Head of HR", subPersona: null, caresAbout: null, from: "guess" }, { title: "head of hr", from: "guess" }],
          fitScoreRule: [{ text: "5: same kind as a client", from: "Your notes" }],
        },
        offer: "Trains new managers in restaurant chains.",
        clients: [{ id: "c1", about: "Something else", domain: "acmeburgers.example" }, { id: "c2", about: "Bank with 700 branches", work: "Built their data warehouse", domain: "bestbankdeals.example" }, { id: "zzz", about: "Nothing" }],
        examples: [{ company: "Never Asked For" }],
      },
    }));
    const v = await build();
    expect(v.profile!.sections.whoWeSellTo.map((l) => [l.text, l.evidence.type])).toEqual([["Restaurant chains, many outlets", "client"], ["Chains with 900 outlets", "guess"], ["Hospitals", "guess"], ["Banks", "source"]]);
    expect(v.profile!.sections.whyNowSignals).toHaveLength(5);
    expect(v.profile!.sections.whoToContact).toHaveLength(1);
    expect(v.offer).toBe("Trains new managers in restaurant chains.");
    expect(v.clients).toHaveLength(3);
    // What a source said stays; what the model adds has to hold up.
    expect(v.clients[0]).toMatchObject({ about: "Restaurant and food chain", domain: "acmeburgers.example" });
    expect(v.clients[1]).toMatchObject({ company: "Copperleaf", about: null, work: null, domain: null });
  });

  it("goes on when one source fails, and says which", async () => {
    await inputs({ notes: NOTES, website: "gone.test", useEmail: true });
    const id = await addText("Proposal.docx", PROPOSAL);
    setFixtureHandler("read_document", (req) => {
      const v = readInput<ReadDocumentVars>(req.user);
      if (v.source === "document") throw new Error("OpenRouter 500: boom");
      return { json: { what: "Notes", companies: [{ name: "Acme Burgers", relation: "current", quote: "we work with Acme Burgers now" }] } };
    });
    const v = await build();
    expect(v.status).toBe("ready");
    expect(v.progress.map((p) => [p.label, p.state, p.detail])).toEqual([
      ["Proposal.docx", "failed", "The AI did not answer. Try again in a minute."],
      ["Your notes", "done", "Found 1 company"],
      ["Your website", "failed", "The website did not open. Check the address, or say what you sell in the notes."],
      ["Your Gmail and Calendar", "failed", "Gmail is not connected. Connect it and build the list again."],
      ["Your client list and who to look for", "done", "5 companies on the list, 4 of them suggested"],
    ]);
    expect((await documentRow(id))!.status).toBe("failed");
  });

  it("fails with something to do when nothing useful was read, or the model is down", async () => {
    await inputs({ notes: "hello, this is a test of the notes box" });
    const empty = await build();
    expect(empty).toMatchObject({ status: "failed", clients: [], profile: null, error: "What you added does not say who you sell to. Add a few notes, such as the clients you work with now and the kind of company you want next." });
    expect(fixtureLog().some((r) => r.step === "build_profile")).toBe(false);

    await inputs({ notes: NOTES });
    setFixtureHandler("build_profile", () => {
      throw new Error("OpenRouter 502: bad gateway");
    });
    const down = await build();
    expect(down).toMatchObject({ status: "failed", error: "The AI did not answer. Try again in a minute.", clients: [] });
    expect(down.progress.at(-1)!.state).toBe("failed");
    // The user can ask again at once.
    setFixtureHandler("build_profile", undefined);
    expect((await build()).status).toBe("ready");
  });

  it("shows each step as it happens, and waits for a document another job is reading", async () => {
    await inputs({ notes: NOTES });
    const id = await addText("Proposal to Hotel Aster.docx", PROPOSAL);
    setFixtureDelay("read_document", 700);
    setFixtureDelay("build_profile", 300);
    const reading = readDocument(db, me, id);
    await requestBuild(db, me);
    const running = buildSetup(db, me, { google: fixtureGoogle(), readPage: noPage });
    const seen: BuildStep[][] = [];
    let done = false;
    void running.then(() => (done = true));
    while (!done) {
      seen.push((await setupView(db, me)).progress);
      await new Promise((r) => setTimeout(r, 40));
    }
    await reading;
    const states = seen.map((steps) => steps.map((x) => x.state).join(" "));
    expect(states).toContain("working working waiting");
    expect(states).toContain("done done working");
    const v = await setupView(db, me);
    expect(v.progress.map((p) => [p.label, p.state, p.detail])).toEqual([["Proposal to Hotel Aster.docx", "done", "Found 3 companies"], ["Your notes", "done", "Found 3 companies"], ["Your client list and who to look for", "done", "5 companies on the list"]]);
    // One read for the document, one for the notes.
    expect(fixtureLog().filter((r) => r.step === "read_document")).toHaveLength(2);
  });

  it("reads the website's home, about and customers pages, and links each company to its page", async () => {
    const pages: Record<string, string> = {
      "https://halden.test": `<title>Halden Learning</title><a href="/about-us">About</a><a href="/contact">Contact</a><a href="/case-studies">Case studies</a><a href="https://elsewhere.test/customers">x</a><p>We run leadership programmes for first time managers in restaurants, hotels and hospitals across the country, with a coach for every group and a check of the results after twelve weeks.</p>`,
      "https://halden.test/about-us": "<p>A team of twenty coaches.</p>",
      "https://halden.test/case-studies": "<p>Client: Acme Burgers for a manager programme</p>",
    };
    const asked: string[] = [];
    const readPage: PageReader = async (url) => {
      asked.push(url);
      return pages[url] ? pageText(pages[url], url) : null;
    };
    await inputs({ website: "halden.test" });
    const v = await build({ readPage });
    expect(asked).toEqual(["https://halden.test", "https://halden.test/about-us", "https://halden.test/case-studies"]);
    expect(v.progress[0]).toMatchObject({ label: "Your website", state: "done", detail: "Read 3 pages. Found 1 company" });
    expect(v.clients[0]).toMatchObject({ company: "Acme Burgers", evidence: { type: "website", url: "https://halden.test/case-studies" } });
    expect(v.offer).toContain("leadership programmes");
  });

  it("drops the result of a build that was replaced by a newer one", async () => {
    await inputs({ notes: NOTES });
    setFixtureDelay("build_profile", 300);
    await requestBuild(db, me);
    const old = buildSetup(db, me, { google: fixtureGoogle(), readPage: noPage });
    await new Promise((r) => setTimeout(r, 150));
    // It looked dead, and the user asked again.
    await db.update(s.quickSetups).set({ requestedAt: new Date(Date.now() + 5), progress: [] }).where(eq(s.quickSetups.userId, me));
    await old;
    const v = await setupView(db, me);
    expect(v).toMatchObject({ status: "building", progress: [], clients: [], profile: null });
  });

  it("uses only this user's documents and clients, and writes only this user's rows", async () => {
    const other = (await createUser(db, "someone@else.test")).id;
    await saveInputs(db, other, { company: "Kestrel Coaching", website: null, notes: "We work with Orbit Pay now", useEmail: false });
    await addText("Theirs.docx", "Client: Tidewater Retail for training of staff", other);
    const theirs = await build({ user: other });
    await inputs({ notes: NOTES });
    const mine = await build();
    expect(mine.clients.map((c) => c.company)).toEqual(["Acme Burgers", "Copperleaf", "Helio Health"]);
    expect(mine.progress.map((p) => p.label)).not.toContain("Theirs.docx");
    expect(await setupView(db, other)).toEqual(theirs);
  });
});
