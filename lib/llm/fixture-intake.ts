/**
 * Fixture replies for the quick setup: reading a document, and building the client list and profile. They work from the
 * real input by simple patterns, so the app can be shown and tested without a model.
 */
import { inflateSync } from "node:zlib";
import { registerDefaultHandler } from "./fixture";
import { readInput } from "./index";
import type { ClientRelation, DocumentFindings } from "@/lib/types";
import type { BuildProfileVars } from "@/prompts/build-profile";
import type { ReadDocumentVars } from "@/prompts/read-document";

/* ---------- Reading ---------- */

const WORD = "[A-Z][\\w&'.-]*[\\w']";
const NAME = `${WORD}(?: (?:${WORD}|[A-Z0-9]+))*`;
const NAMES = `(${NAME}(?:, ${NAME})*(?:,? and ${NAME})?)`;
/** The words before a company's name that say how it stands. The first that matches a company wins. */
const PATTERNS: [ClientRelation, string][] = [
  ["past", "(?:[Pp]ast|[Ff]ormer|[Pp]revious) clients?(?: include| are|:)"],
  ["past", "(?:did(?: (?:a|an|the|some|one|two|three)(?: \\w+){1,3} (?:for|with))?|worked (?:with|for)|used to work (?:with|for)|(?:delivered|completed|finished) (?:\\w+ ){0,6}for)"],
  ["talking", "(?:[Tt]alking (?:to|with)|[Ii]n talks with|[Pp]roposal (?:to|for)|[Pp]repared for|[Pp]itch(?:ed|ing) (?:to )?|[Mm]et(?: with)?|[Qq]uote (?:to|for))"],
  ["example", "(?:[Cc]ompanies|[Ff]irms|[Bb]rands|[Bb]usinesses) (?:like|such as)|[Mm]ore like|[Dd]ream clients?(?: include| are|:)|[Tt]argets?(?: include| are|:)"],
  ["current", "(?:[Ww]ork(?:ing)? with|[Ww]ork for|(?:[Cc]urrent )?[Cc]lients?(?: include| are|:)|[Cc]ustomers? (?:include|are)|[Cc]ustomers?:|[Ss]igned (?:with )?|[Ww]e serve)"],
];

const KIND: [RegExp, string][] = [
  [/burger|pizza|restaurant|kitchen|foods?\b|cafe|bak(?:ery|es)/i, "Restaurant and food chain"],
  [/bank|finance|capital|pay\b/i, "Bank and lender"],
  [/health|hospital|clinic|care\b|diagnostic/i, "Healthcare provider"],
  [/hotel|resort/i, "Hotel group"],
  [/school|academy|learning|university/i, "Education provider"],
  [/logistic|freight/i, "Logistics company"],
  [/software|tech|labs?\b/i, "Software company"],
  [/retail|stores?\b|mart\b/i, "Retail chain"],
];
const kindOf = (s: string) => KIND.find(([re]) => re.test(s))?.[1] ?? null;

type Company = DocumentFindings["companies"][number];

/** Rows of a sheet or table whose header has a column of companies. */
function fromTable(text: string, quote: (s: string) => string): Company[] {
  const out: Company[] = [];
  let head: string[] | null = null;
  for (const line of text.split("\n")) {
    const cells = line.split(line.includes(" | ") ? " | " : ",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cells.length < 2) {
      head = null;
      continue;
    }
    const at = cells.findIndex((c) => /^(?:client|company|customer|account)(?: name)?$/i.test(c));
    if (at >= 0) {
      head = cells.map((c) => c.toLowerCase());
      continue;
    }
    const name = head?.[head.findIndex((h) => /^(?:client|company|customer|account)/.test(h))] && cells[head.findIndex((h) => /^(?:client|company|customer|account)/.test(h))];
    if (!head || !name) continue;
    const cell = (re: RegExp) => cells[head!.findIndex((h) => re.test(h))] || null;
    const rest = cells.join(" ").toLowerCase();
    const relation: ClientRelation = /target|example|dream/.test(rest) ? "example" : /talk|proposal|pitch|quote/.test(rest) ? "talking" : /past|complete|ended|former|20(?:1\d|2[0-5])/.test(rest) ? "past" : "current";
    out.push({ name, about: cell(/about|industry|sector|type/) ?? kindOf(name), relation, work: cell(/work|project|what|service/), quote: quote(line) });
  }
  return out;
}

function read(v: ReadDocumentVars, text: string): Omit<DocumentFindings, "what"> & { what: string } {
  const clip = (s: string) => s.trim().split(/\s+/).slice(0, 18).join(" ");
  const companies = fromTable(text, clip);
  const known = new Set(companies.map((c) => c.name.toLowerCase()));
  // One clause at a time: "we work with A now, are talking to B, did C last year".
  const clauses = text.split(/[\n;]|(?<=[a-z)])\.\s|,\s+(?=(?:and |are |we |did |have |in |used |met ))/);
  for (const clause of clauses) {
    for (const [relation, before] of PATTERNS) {
      const m = new RegExp(`(?:^|[^\\w])(?:${before})\\s*${NAMES}`).exec(clause);
      if (!m) continue;
      for (const raw of m[1]!.split(/, (?:and )?| and /)) {
        const name = raw.replace(/ (?:by|on|in|now|Pvt|Private|Ltd|Limited)\b.*$/, "").trim();
        if (!name || known.has(name.toLowerCase())) continue;
        known.add(name.toLowerCase());
        const said = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:,| is| \\()\\s*(?:an? |the )?([a-z][\\w -]{4,50})`).exec(text)?.[1];
        const work = /\b(?:for|:)\s+(?:an? |the )?([a-z][\w -]{6,80})$/.exec(clause.slice(m.index + m[0].length))?.[1];
        companies.push({ name, about: said && /chain|bank|company|provider|group|maker|firm|store|hospital|school/.test(said) ? said.trim() : kindOf(name), relation, work: work?.trim() ?? null, quote: clip(clause) });
      }
      break;
    }
  }
  const lines = text.split(/\n|(?<=\w)\.\s/).map((l) => l.trim());
  const after = (re: RegExp) => lines.flatMap((l) => re.exec(l)?.[1]?.replace(/[.:]+$/, "").trim() || []).slice(0, 5);
  return {
    what: v.source === "notes" ? "Your notes" : v.source === "website" ? "Pages of your website" : /proposal/i.test(`${v.name} ${text.slice(0, 200)}`) ? "Proposal" : /client|customer/i.test(v.name) ? "Client list" : "Document about your work",
    companies,
    offer: after(/\b[Ww]e ((?:sell|offer|provide|run|make|design|build)\b.{8,160})/).map((s) => `${s[0]!.toUpperCase()}${s.slice(1)}.`)[0] ?? null,
    sellsTo: after(/(?:[Ii]deal customers?|[Ww]e sell to|[Bb]est clients?|[Ww]ho we sell to)(?: are| is|:)?\s+([a-zA-Z].{6,140})/).concat(v.source === "website" ? after(/[Ww]e work (across .{3,40}?) with/).map((s) => `Companies ${s}`) : []),
    contacts: [...new Set(text.match(/\b(?:Head of (?:HR|People|Learning|Operations|Marketing|Sales|Procurement|IT)|HR Director|CHRO|CFO|COO|Founder|Procurement Manager|L&D Manager)\b/g) ?? [])].slice(0, 5),
    signals: after(/(?:[Bb]uy when|[Gg]ood time is when|[Ss]ignals?:|[Ww]hy now:)\s*(.{6,140})/),
    avoid: after(/(?:[Aa]void|[Nn]ot a fit:?|[Dd]o not (?:contact|approach))\s+(.{4,140})/),
  };
}

/** Words of a plain PDF: text drawn as "(...) Tj". Most real files use other encodings, and then only the file's name is left. */
function pdfWords(data: Uint8Array): string {
  const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const all = raw.toString("latin1");
  const parts = [all];
  for (const m of all.matchAll(/stream\r?\n/g)) {
    try {
      parts.push(inflateSync(raw.subarray(m.index + m[0].length, all.indexOf("endstream", m.index)), { maxOutputLength: 2_000_000 }).toString("latin1"));
    } catch {
      // A picture, a font, or text that is not compressed.
    }
  }
  return parts.flatMap((p) => [...p.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((m) => m[1]!.replace(/\\([()\\])/g, "$1"))).join("\n");
}

registerDefaultHandler("read_document", (req) => {
  const v = readInput<ReadDocumentVars>(req.user);
  if (v.text !== null) return { json: read(v, v.text) };
  const words = (req.documents ?? []).map((d) => pdfWords(d.data)).join("\n").trim();
  const text = `${v.name.replace(/\.\w+$/, "").replace(/[_-]+/g, " ")}\n${words}`;
  return { json: read(v, text), ...(words ? { documentText: text } : {}) };
});

/* ---------- The profile ---------- */

/** Made up companies: the repository is public, and no test should name a real one. */
const EXAMPLES: Record<string, { company: string; domain: string; about: string; why: string }[]> = {
  food: [
    { company: "Saffron Table", domain: "saffrontable.test", about: "Casual dining restaurant chain", why: "Runs many outlets with large front line teams" },
    { company: "Bluepeak Coffee", domain: "bluepeakcoffee.test", about: "Coffee shop chain", why: "Opens new shops every year" },
    { company: "Tidewater Foods", domain: "tidewaterfoods.test", about: "Packaged food maker", why: "Growing food brand with its own sales team" },
  ],
  any: [
    { company: "Northwind Logistics", domain: "northwindlogistics.test", about: "Logistics company", why: "Large teams spread over many sites" },
    { company: "Cedar Retail", domain: "cedarretail.test", about: "Retail chain", why: "Opens new stores and hires for them" },
    { company: "Lumen Diagnostics", domain: "lumendiagnostics.test", about: "Diagnostic centre chain", why: "Adds centres in new cities" },
    { company: "Kestrel Hotels", domain: "kestrelhotels.test", about: "Hotel group", why: "Hires and trains staff all year" },
    { company: "Orbit Software", domain: "orbitsoftware.test", about: "Business software company", why: "Growing team with new managers" },
  ],
};

registerDefaultHandler("build_profile", (req) => {
  const v = readInput<BuildProfileVars>(req.user);
  const about = (c: BuildProfileVars["clients"][number]) => c.about ?? kindOf(`${c.company} ${c.domain ?? ""}`);
  const kinds = new Map<string, string[]>();
  for (const c of v.clients) {
    const kind = kindOf(`${c.company} ${about(c) ?? ""}`);
    if (kind) kinds.set(kind, [...(kinds.get(kind) ?? []), c.company]);
  }
  const [top, second] = [...kinds].sort((a, b) => b[1].length - a[1].length);
  const heard = (key: "sellsTo" | "contacts" | "signals" | "avoid") => v.sources.flatMap((s) => s[key].map((text) => ({ text, from: s.name })));
  const plural = (kind: string) => `${kind.replace(/company$/, "companie").replace(/bank and lender/i, "Banks and lender")}s`;
  const contacts = heard("contacts");
  const food = top?.[0] === "Restaurant and food chain";
  return {
    json: {
      sections: {
        whoWeSellTo: [
          ...(top ? [{ text: `${plural(top[0])}, like ${top[1].slice(0, 2).join(" and ")}`, from: top[1][0]! }] : []),
          ...heard("sellsTo"),
          ...(second ? [{ text: plural(second[0]), from: second[1][0]! }] : []),
          { text: "Companies with teams in more than one city", from: "guess" },
        ].slice(0, 5),
        whyNowSignals: [...heard("signals"), { text: "Opens new sites or enters a new city", from: "guess" }, { text: "Hires a new head of HR or operations", from: "guess" }].slice(0, 5),
        whoToContact: [
          ...contacts.map((c) => ({ title: c.text, subPersona: "Named by you", caresAbout: "The result your past work gave", from: c.from })),
          { title: "Head of HR", subPersona: "People leader", caresAbout: "Keeping and training front line staff", from: "guess" },
          { title: "Head of Operations", subPersona: "Runs the sites", caresAbout: "The same standard at every site", from: "guess" },
        ],
        exclusions: [...heard("avoid"), { text: "Companies with fewer than 50 staff", from: "guess" }, { text: "Firms that sell the same thing as you", from: "guess" }].slice(0, 5),
        fitScoreRule: [
          { text: "5: the same kind of company as a client, with news from the last 90 days", from: "guess" },
          { text: "3: the same kind of company, with no recent news", from: "guess" },
          { text: "1: another kind of company, or one in the exclusions", from: "guess" },
        ],
      },
      offer: v.sources.find((s) => s.offer)?.offer ?? null,
      clients: v.clients.flatMap((c) => (c.about ? [] : [{ id: c.id, about: about(c), work: null, domain: null, sameAs: null }])),
      examples: [...(food ? EXAMPLES.food! : []), ...EXAMPLES.any!].filter((e) => !v.leaveOut.includes(e.company) && !v.clients.some((c) => c.company === e.company)).slice(0, v.examplesWanted),
    },
  };
});
