/** Default fixture handlers, one per pipeline step. They stand in for the model in tests and demos. */
import { signalOf } from "@/lib/signals";
import { readInput } from "./index";
import { registerDefaultHandler } from "./fixture";
import type { ClientDiscoveryVars } from "@/prompts/client-discovery";
import type { IcpDraftVars } from "@/prompts/icp-draft";
import type { IcpReviseVars } from "@/prompts/icp-revise";
import type { IcpSamplesVars } from "@/prompts/icp-samples";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import type { QualityCheckVars } from "@/prompts/quality-check";
import type { FollowUpWriterVars } from "@/prompts/follow-up-writer";
import { DISCOVERY_ASK, DISCOVERY_ASK_SHORT } from "@/prompts/baseline-voice";

const has = (s: string, words: string[]) => words.some((w) => s.toLowerCase().includes(w));
const titleCase = (domain: string) =>
  domain
    .split(".")[0]!
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

registerDefaultHandler("client_discovery", (req) => {
  const v = readInput<ClientDiscoveryVars>(req.user);
  const clients = [];
  for (const c of v.candidates) {
    const sentCommercial = c.messages.find(
      (m) => m.direction === "sent" && has(`${m.subject} ${m.snippet}`, ["invoice", "proposal", "contract", "agreement"]),
    );
    const receivedSigned = c.messages.find(
      (m) => m.direction === "received" && has(`${m.subject} ${m.snippet}`, ["signed", "purchase order", "sow", "approved"]),
    );
    const evidence = receivedSigned ?? sentCommercial;
    if (evidence) {
      const text = `${evidence.subject} ${evidence.snippet}`.toLowerCase();
      const type = has(text, ["purchase order", "signed", "sow", "agreement", "contract"])
        ? "signed_document"
        : has(text, ["invoice"])
          ? "invoice"
          : "proposal";
      clients.push({ company: titleCase(c.domain), domain: c.domain, evidenceType: type, evidenceRef: evidence.id, note: `${evidence.subject} (${evidence.date.slice(0, 10)})` });
    } else if (c.meetings.length >= 2) {
      clients.push({ company: titleCase(c.domain), domain: c.domain, evidenceType: "repeat_meetings", evidenceRef: c.meetings[0]!.id, note: `${c.meetings.length} meetings, latest ${c.meetings[0]!.date.slice(0, 10)}` });
    }
  }
  return { json: { clients } };
});

registerDefaultHandler("icp_draft", (req) => {
  const v = readInput<IcpDraftVars>(req.user);
  const first = v.clients[0];
  const cite = (i: number) => {
    const c = v.clients[i % v.clients.length]!;
    return { type: "client", ref: c.id, label: c.company };
  };
  const answer = v.answers[0];
  return {
    json: {
      sections: {
        whoWeSellTo: [
          { text: "Mid-size companies with 200 to 2,000 employees and an HR or learning budget", evidence: first ? cite(0) : { type: "guess" } },
          { text: "Education, health, retail and fintech sectors", evidence: v.clients.length > 1 ? cite(1) : { type: "guess" } },
        ],
        moreLikeThis: v.clients.slice(0, 50).map((c) => ({ text: c.company, domain: c.domain ?? undefined, evidence: { type: "client", ref: c.id, label: c.company } })),
        whyNowSignals: [
          { text: "Fast hiring or a recent funding round", evidence: first ? cite(0) : { type: "guess" } },
          { text: "An annual event or offsite in the next 3 months", evidence: { type: "guess" } },
        ],
        whoToContact: [
          { text: "Head of HR", title: "Head of HR", subPersona: "People leader", caresAbout: "Engagement and retention of new joiners", evidence: first ? cite(0) : { type: "guess" } },
          { text: "L&D Manager", title: "L&D Manager", subPersona: "Learning owner", caresAbout: "Participation and measurable outcomes", evidence: { type: "guess" } },
        ],
        exclusions: [
          answer
            ? { text: answer.answer, evidence: { type: "answer", ref: answer.id, label: "Your answer" } }
            : { text: "Companies under 50 employees", evidence: { type: "guess" } },
        ],
        fitScoreRule: [
          { text: "5: matches sector and size, with a why now signal in the last 90 days", evidence: { type: "guess" } },
          { text: "3: matches sector and size, no recent signal", evidence: { type: "guess" } },
          { text: "1: outside the sectors above or in an exclusion", evidence: { type: "guess" } },
        ],
      },
      gapQuestions:
        v.answers.length > 0
          ? []
          : [
              { id: "q1", section: "exclusions", question: "Which kinds of company enquired but never bought?" },
              { id: "q2", section: "whoWeSellTo", question: "What is a typical deal size?" },
              { id: "q3", section: "whoToContact", question: "Who usually signs off on the purchase?" },
            ],
    },
  };
});

const SAMPLE_POOL = [
  { company: "Northwind Logistics", domain: "northwind-logistics.test", reason: "Logistics firm with 800 staff, hiring fast", lines: "Who we sell to, Why now" },
  { company: "Bluepeak Software", domain: "bluepeak.test", reason: "Software company with 350 staff after a funding round", lines: "Who we sell to, Why now" },
  { company: "Lumen Diagnostics", domain: "lumen-diagnostics.test", reason: "Health company with 1,200 staff and an HR team", lines: "Who we sell to" },
  { company: "Tidewater Retail", domain: "tidewater-retail.test", reason: "Retail chain with 1,800 staff, borderline on size", lines: "Who we sell to" },
  { company: "Pixel Lane Studio", domain: "pixel-lane.test", reason: "Agency with 60 staff, only just fits on size", lines: "Who we sell to" },
  { company: "Orbit Pay", domain: "orbit-pay.test", reason: "Fintech with 500 staff planning an annual offsite", lines: "Who we sell to, Why now" },
  { company: "Cedar Health Network", domain: "cedar-health.test", reason: "Hospital group with 2,000 staff", lines: "Who we sell to" },
  { company: "Kestrel Learning", domain: "kestrel-learning.test", reason: "Education company with 400 staff opening a new office", lines: "Who we sell to, Why now" },
];

registerDefaultHandler("icp_samples", (req) => {
  const v = readInput<IcpSamplesVars>(req.user);
  const skip = new Set(v.exclude.map((x) => x.toLowerCase()));
  const samples = SAMPLE_POOL.filter((x) => !skip.has(x.company.toLowerCase()))
    .slice(0, 5)
    .map((x) => ({ company: x.company, domain: x.domain, reason: `${x.reason} (${x.lines})` }));
  return { json: { samples } };
});

registerDefaultHandler("icp_revise", (req) => {
  const v = readInput<IcpReviseVars>(req.user);
  const sections = JSON.parse(JSON.stringify(v.sections)) as IcpReviseVars["sections"];
  const cite = (id: string) => ({ type: "answer", ref: id, label: "Your feedback" });
  const changes: string[] = [];
  for (const f of v.feedback) {
    if (f.kind === "not_a_fit") {
      sections.exclusions.push({ text: f.text || `Companies like ${f.company}`, evidence: cite(f.id) as never });
      changes.push(`an exclusion for companies like ${f.company}`);
    } else if (f.kind === "good_fit" && f.text) {
      sections.whoWeSellTo.push({ text: `Companies like ${f.company}: ${f.text}`, evidence: cite(f.id) as never });
      changes.push(`a line for companies like ${f.company}`);
    } else if (f.kind === "change_request") {
      sections.whoWeSellTo.push({ text: f.text, evidence: cite(f.id) as never });
      changes.push("your requested change to Who we sell to");
    }
  }
  return { json: { sections, summary: changes.length ? `Added ${changes.join(", ")}.` : "Kept the ICP as it was; the feedback confirmed it." } };
});

registerDefaultHandler("voice_profile", (req) => {
  const v = readInput<{ examples: { subject?: string; body: string }[] }>(req.user);
  const words = v.examples.map((e) => e.body.split(/\s+/).filter(Boolean).length);
  const avg = Math.round(words.reduce((a, b) => a + b, 0) / Math.max(1, words.length));
  const firstLine = v.examples[0]?.body.split("\n")[0] ?? "Hi";
  return {
    json: {
      opening: `Greets by first name ("${firstLine.slice(0, 30)}"), then names something specific about the company.`,
      length: `About ${avg} words in 2 or 3 short paragraphs.`,
      tone: "Friendly and direct, no jargon.",
      ask: "Invites them to a 20 minute call, as a statement at the end.",
      avoid: ["I hope this email finds you well", "Long introductions about us"],
    },
  };
});

/* ---------- Lead research ---------- */

type PoolEntry = {
  company: string;
  domain: string;
  person: string;
  title: string;
  persona: string;
  daysAgo: number;
  signal: string;
  linkedin: boolean;
  publicEmail: boolean;
};

const NAMED: PoolEntry[] = [
  { company: "Helio Health", domain: "helio-health.test", person: "Anika Rao", title: "Head of HR", persona: "People leader", daysAgo: 12, signal: "raised a Series B and plans to double its team", linkedin: true, publicEmail: false },
  { company: "KiteKart", domain: "kitekart.test", person: "Farhan Ali", title: "L&D Manager", persona: "Learning owner", daysAgo: 20, signal: "opened a new Pune office with 300 hires", linkedin: false, publicEmail: false },
  { company: "Ridgeline Learning", domain: "ridgeline-learning.test", person: "Isha Menon", title: "Head of HR", persona: "People leader", daysAgo: 35, signal: "announced an annual offsite for 600 staff", linkedin: true, publicEmail: false },
  { company: "Copperleaf Bank", domain: "copperleaf.test", person: "Rhea Kapoor", title: "Head of HR", persona: "People leader", daysAgo: 200, signal: "won a best workplaces award", linkedin: true, publicEmail: true },
];

const GENERATED: PoolEntry[] = Array.from({ length: 30 }, (_, i) => ({
  company: `Fixture Company ${i + 1}`,
  domain: `fixture-co-${i + 1}.test`,
  person: `Person ${String.fromCharCode(65 + (i % 26))} Example`,
  title: i % 2 ? "L&D Manager" : "Head of HR",
  persona: i % 2 ? "Learning owner" : "People leader",
  daysAgo: 5 + i,
  signal: `is hiring ${50 + i * 10} people this quarter`,
  linkedin: i % 3 !== 0,
  publicEmail: i % 2 === 0,
}));

export const RESEARCH_POOL = [...NAMED, ...GENERATED];

registerDefaultHandler("lead_research", (req) => {
  const v = readInput<{
    today: string;
    excludedCompanies: string[];
    excludedDomains: string[];
    foundThisRun: string[];
    sideBySide?: { search: number } | null;
  }>(req.user);
  const taken = new Set([...v.excludedCompanies, ...v.foundThisRun].map((c) => c.toLowerCase()));
  // Searches that run side by side each take the next one in line, as they would each find another company.
  const free = RESEARCH_POOL.filter((p) => !taken.has(p.company.toLowerCase()) && !v.excludedDomains.includes(p.domain));
  const pick = free[(v.sideBySide?.search ?? 1) - 1];
  if (!pick) return { json: { none: true, why: "no more companies in the fixture pool" } };
  return { json: fixtureLeadJson(pick, v.today), searchResults: fixtureSearchResults(pick), webSearches: 3 };
});

export function fixtureLeadJson(p: PoolEntry, today: string) {
  const date = new Date(Date.parse(today) - p.daysAgo * 86_400_000).toISOString().slice(0, 10);
  const base = `https://${p.domain}`;
  const slug = p.person.toLowerCase().replace(/\s+/g, "-");
  return {
    company: p.company,
    website: base,
    stakeholderName: p.person,
    title: p.title,
    subPersona: p.persona,
    fitScore: 4,
    reason: `${p.company} ${p.signal}.`,
    whyItMatters: "New joiners may need a better first week.",
    reasonUrl: `https://news.example.test/${p.domain}/announcement`,
    reasonDate: date,
    linkedinUrl: p.linkedin ? `https://www.linkedin.com/in/${slug}` : null,
    email: p.publicEmail ? `hello@${p.domain}` : null,
    emailSourceUrl: p.publicEmail ? `${base}/contact` : null,
    evidence: [
      { url: `https://news.example.test/${p.domain}/announcement`, publishedOn: date, quote: `${p.company} ${p.signal}.`, kind: "reason" },
      { url: `${base}/about`, publishedOn: null, quote: `${p.company} team page`, kind: "company" },
      { url: `${base}/team`, publishedOn: null, quote: `${p.person}, ${p.title}`, kind: "stakeholder" },
    ],
  };
}

export function fixtureSearchResults(p: PoolEntry) {
  const base = `https://${p.domain}`;
  const slug = p.person.toLowerCase().replace(/\s+/g, "-");
  return [
    { url: `https://news.example.test/${p.domain}/announcement`, title: `${p.company} news` },
    { url: `${base}/about`, title: p.company },
    { url: `${base}/team`, title: `${p.company} team` },
    ...(p.publicEmail ? [{ url: `${base}/contact`, title: "Contact" }] : []),
    ...(p.linkedin ? [{ url: `https://www.linkedin.com/in/${slug}`, title: `${p.person} | LinkedIn` }] : []),
  ];
}

/* ---------- Draft writer and quality check ---------- */

/** "We do this now for a hotel chain." The name only when the user allowed it. */
function similarWorkLine(w: DraftWriterVars["similarWork"]) {
  if (!w) return "";
  const kind = /^(an?|the) /i.test(w.what) ? w.what : `${/^[aeiou]/i.test(w.what) ? "an" : "a"} ${w.what.charAt(0).toLowerCase()}${w.what.slice(1)}`;
  return `${w.relation === "current" ? "We do this now for" : "We have done this for"} ${w.name ?? kind}.`;
}

registerDefaultHandler("draft_writer", (req) => {
  const v = readInput<DraftWriterVars>(req.user);
  const first = (v.lead.stakeholderName ?? "there").split(" ")[0];
  const notes = v.feedbackNotes.join(" ").toLowerCase();
  const shorter = notes.includes("shorter");
  const noGreeting = notes.includes("greeting");
  const prior = v.priorContact[0];
  const offer = v.whatWeSell[0]?.toLowerCase() ?? "teams like yours";
  if (v.channel === "linkedin") {
    const ask = DISCOVERY_ASK_SHORT;
    const body = `${noGreeting ? "" : `Hi ${first}, `}saw that ${v.lead.reason} ${ask}`.trim();
    return { json: { subject: null, body } };
  }
  const lines = [
    `Saw that ${v.lead.reason}`,
    prior ? `It has been a while since we last spoke (${prior.subject}, ${prior.date.slice(0, 7)}).` : "",
    v.personaCaresAbout ? `Teams at that stage often worry about ${v.personaCaresAbout.toLowerCase()}.` : "",
    shorter ? "" : `We work with ${offer}, and ${v.voice.hookText ? v.voice.hookText : "we keep it simple for your side"}.`,
    similarWorkLine(v.similarWork),
    DISCOVERY_ASK,
  ].filter(Boolean);
  const body = `${noGreeting ? "" : `Hi ${first},\n\n`}${lines.join(" ")}`;
  return { json: { subject: `${v.lead.company} and a quick idea`, body } };
});

registerDefaultHandler("quality_check", (req) => {
  const v = readInput<QualityCheckVars>(req.user);
  const reasons: string[] = [];
  if (!v.body.includes(v.lead.company)) reasons.push("Does not mention the lead's company.");
  if (/guarantee/i.test(v.body)) reasons.push("Claims a guarantee that is not in the evidence.");
  if ((v.body.match(/\?/g) ?? []).length > 1) reasons.push("Makes more than one ask.");
  return { json: { pass: reasons.length === 0, reasons } };
});

registerDefaultHandler("follow_up_writer", (req) => {
  const v = readInput<FollowUpWriterVars>(req.user);
  const first = (v.lead.stakeholderName ?? "there").split(" ")[0];
  const point = v.stepPurpose.split(/[:.]/)[0]!.toLowerCase();
  const ask = "The 20 minute call is still on offer, whenever suits you.";
  if (v.channel === "linkedin") {
    return { json: { subject: null, body: `Hi ${first}, following up on my note about ${v.lead.company}. One more thought: ${point}. ${ask}` } };
  }
  const body = `Hi ${first},\n\nFollowing up on my note about ${v.lead.company} (step ${v.stepNumber}). One more thought: ${point}. ${ask}`;
  return { json: { subject: null, body } };
});

/* ---------- LinkedIn lookup (R5) ---------- */

registerDefaultHandler("linkedin_lookup", (req) => {
  const v = readInput<{ name: string; company: string }>(req.user);
  const p = RESEARCH_POOL.find((x) => x.company.toLowerCase() === v.company.toLowerCase());
  if (!p) return { json: { match: "none", linkedinUrl: null }, searchResults: [], webSearches: 2 };
  const slug = p.person.toLowerCase().replace(/\s+/g, "-");
  // Same name at another company: must not be picked.
  const decoy = { url: `https://www.linkedin.com/in/${slug}-consulting`, title: `${p.person} - Consultant - Brightline Advisory | LinkedIn` };
  const real = { url: `https://www.linkedin.com/in/${slug}-${p.domain.split(".")[0]}`, title: `${p.person} - ${p.title} - ${p.company} | LinkedIn` };
  return {
    json: { match: "same", linkedinUrl: p.linkedin ? real.url : decoy.url, name: p.person, title: p.title, why: "Name and company match." },
    searchResults: p.linkedin ? [decoy, real] : [decoy],
    webSearches: p.linkedin ? 1 : 2,
  };
});

/* ---------- Person profile (R2) ---------- */

registerDefaultHandler("person_profile", (req) => {
  const v = readInput<{ today: string; name: string; title: string; company: string; domain: string }>(req.user);
  const p = RESEARCH_POOL.find((x) => x.company.toLowerCase() === v.company.toLowerCase());
  if (!p) return { json: { about: [] }, searchResults: [], webSearches: 1 };
  const talkDate = new Date(Date.parse(v.today) - (p.daysAgo + 30) * 86_400_000).toISOString().slice(0, 10);
  const searchResults = [
    { url: `https://${p.domain}/team`, title: `${p.company} team` },
    { url: `https://news.example.test/${p.domain}/talk`, title: `${p.person} on building teams` },
  ];
  return {
    json: {
      about: [
        { text: `${p.title} at ${p.company}, listed on the company's team page.`, url: `https://${p.domain}/team`, date: null, guess: false },
        { text: `Spoke about onboarding new hires at a people leaders' meetup in ${talkDate.slice(0, 7)}.`, url: `https://news.example.test/${p.domain}/talk`, date: talkDate, guess: false },
        { text: "Probably owns the budget for team programmes.", url: null, date: null, guess: true },
      ],
    },
    searchResults,
    webSearches: 2,
  };
});

/* ---------- What the company does ---------- */

registerDefaultHandler("company_profile", (req) => {
  const v = readInput<{ company: string; pages: { url: string }[]; reason: string | null }>(req.user);
  const does: Record<string, [string, string, string]> = {
    "Helio Health": ["Runs diagnostic centres in Karnataka", "runs diagnostic centres and home sample collection for hospitals and families.", "Diagnostics"],
    KiteKart: ["Same day delivery for online shops", "delivers parcels the same day for online shops.", "Logistics"],
    "Ridgeline Learning": ["Online certificates for working engineers", "sells online certificate courses to working engineers and their employers.", "Education"],
    "Copperleaf Bank": ["Private bank for small businesses", "lends to small businesses and runs their current accounts and payroll.", "Banking"],
  };
  const [short, text, industry] = does[v.company] ?? ["Business software for factories", "makes software that factories use to plan shifts and maintenance.", "Software"];
  const url = v.pages[0]?.url ?? "https://news.example.test/profile";
  return {
    json: { short, summary: `${v.company} ${text}`, industry, size: v.pages.length ? "400 staff" : null, place: v.pages.length ? "Pune, India" : null, url, reasonKind: signalOf(v.reason) },
    ...(v.pages.length ? {} : { searchResults: [{ url, title: v.company, excerpt: `${v.company} ${text}` }], webSearches: 1 }),
  };
});

/* ---------- Email lookup (R4), on request for one lead ---------- */

registerDefaultHandler("email_lookup", (req) => {
  const v = readInput<{ name: string; company: string; domain: string }>(req.user);
  const page = { url: `https://${v.domain}/team`, title: `${v.company} team` };
  const [first, last] = v.name.toLowerCase().split(" ");
  // One made up company publishes nothing, so tests and demos show that answer too.
  if (v.domain === "helio-health.test") return { json: { email: null, kind: null, sourceUrl: null }, searchResults: [page], webSearches: 3 };
  return { json: { email: `${first}.${last}@${v.domain}`, kind: "person", sourceUrl: page.url }, searchResults: [page], webSearches: 1 };
});

/* ---------- Quick setup and client matching ---------- */

import "./fixture-intake";
import "./fixture-match";
