import { z } from "zod";

/**
 * I4: every ICP line carries an evidence reference or the label Guess.
 * - client: a row in `clients` (ref is the client id)
 * - answer: the user's answer to a gap question or questionnaire (ref is the question id)
 * - source: something added in the quick setup (ref is a setup_documents id, "notes" or "website"; label is its name)
 * - guess: inferred, no evidence
 */
export const EvidenceRefSchema = z.object({
  type: z.enum(["client", "answer", "source", "guess"]),
  ref: z.string().optional(),
  label: z.string().optional(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

export const IcpLineSchema = z.object({
  text: z.string().min(1),
  evidence: EvidenceRefSchema,
});
export type IcpLine = z.infer<typeof IcpLineSchema>;

export const ContactLineSchema = IcpLineSchema.extend({
  /** Job title, for example "Head of HR". */
  title: z.string().min(1),
  subPersona: z.string().min(1),
  caresAbout: z.string().min(1),
});
export type ContactLine = z.infer<typeof ContactLineSchema>;

export const MoreLikeThisSchema = IcpLineSchema.extend({
  domain: z.string().optional(),
});

/** I3: the six ICP sections. */
export const IcpSectionsSchema = z.object({
  whoWeSellTo: z.array(IcpLineSchema),
  moreLikeThis: z.array(MoreLikeThisSchema).max(50),
  whyNowSignals: z.array(IcpLineSchema),
  whoToContact: z.array(ContactLineSchema),
  exclusions: z.array(IcpLineSchema),
  fitScoreRule: z.array(IcpLineSchema),
});
export type IcpSections = z.infer<typeof IcpSectionsSchema>;

export const ICP_SECTION_LABELS: Record<keyof IcpSections, string> = {
  whoWeSellTo: "Who we sell to",
  moreLikeThis: "More like this",
  whyNowSignals: "Why now signals",
  whoToContact: "Who to contact",
  exclusions: "Exclusions",
  fitScoreRule: "Fit score rule (1 to 5)",
};

/** A sample company the current ICP would pick, shown so the user can say "yes, more like this" or "no". */
export const IcpSampleSchema = z.object({
  id: z.string(),
  company: z.string().min(1),
  domain: z.string().optional(),
  /** One line: why this ICP would pick it. */
  reason: z.string().min(1),
  vote: z.enum(["up", "down"]).optional(),
  /** The user's optional reason for the vote. */
  note: z.string().optional(),
});
export type IcpSample = z.infer<typeof IcpSampleSchema>;

/** Kept on a draft that was redrafted from feedback, so the page can show what changed. */
export type IcpRevision = {
  baseSections: IcpSections;
  basedOnVersion: number;
  summary: string;
  request: string | null;
};

export const GapQuestionSchema = z.object({
  id: z.string(),
  section: z.string().optional(),
  question: z.string(),
  answer: z.string().optional(),
});
export type GapQuestion = z.infer<typeof GapQuestionSchema>;

/** What a lead's company does, from its own website or a page found by search. */
export type CompanyProfile = {
  /** A few words for the collapsed lead: "Private bank for small businesses". */
  short: string;
  /** One or two sentences: what it does and for whom. */
  summary: string;
  industry: string | null;
  /** Only as printed on the page: "4,000 staff", "14 centres". */
  size: string | null;
  place: string | null;
  /** The page it comes from. */
  url: string;
};

/** How a company on the client list stands to the user. "example": not a client, but the kind to find more of. */
export const CLIENT_RELATIONS = ["current", "talking", "past", "example"] as const;
export type ClientRelation = (typeof CLIENT_RELATIONS)[number];
export const RELATION_LABELS: Record<ClientRelation, string> = {
  current: "Working with now",
  talking: "In talks",
  past: "Worked with before",
  example: "Example",
};

export const EMAIL_EVIDENCE = ["proposal", "invoice", "signed_document", "repeat_meetings", "other"] as const;
export const CLIENT_EVIDENCE = [...EMAIL_EVIDENCE, "document", "notes", "website", "user", "suggested"] as const;
export type ClientEvidence = (typeof CLIENT_EVIDENCE)[number];

/** What the build stores when no source says what a contact cares about. Pages and prompts leave it out. */
export const NOT_KNOWN = "Not known yet";

/** Why a lead suits this user, worked out by comparing it with the client list. */
export type ClientMatch = {
  /** One or two sentences to the user, naming the client: "You work with Acme Burgers now. Copperleaf also runs ...". */
  why: string;
  /** The client it is like, exactly as on the list. Null when none is close, and `why` then says what it does fit. */
  client: string | null;
  relation: ClientRelation | null;
  strength: "close" | "partial" | "none";
  /** The news in a few words for the closed line: "Opened 17 stores across five states". Null when the model gave none that checks out. */
  headline?: string | null;
  /** Fingerprint of the client list and profile it was made from. When they change, the lead is compared again. */
  key: string;
};

/* ---------- Quick setup ---------- */

export const DOCUMENT_KINDS = ["pdf", "word", "slides", "sheet", "text"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** One line of the build's progress, shown to the user as it happens. */
export type BuildStep = { key: string; label: string; state: "waiting" | "working" | "done" | "failed"; detail: string | null };

/** What one document, or the user's notes, says that helps to find leads. */
export type DocumentFindings = {
  /** What it is, in a few words: "Proposal to a hotel chain". */
  what: string;
  companies: { name: string; about: string | null; relation: ClientRelation; work: string | null; /** The words it comes from. */ quote: string | null }[];
  offer: string | null;
  sellsTo: string[];
  contacts: string[];
  signals: string[];
  avoid: string[];
};

/** V3: structured voice notes. */
export const VoiceNotesSchema = z.object({
  opening: z.string(),
  length: z.string(),
  tone: z.string(),
  ask: z.string(),
  avoid: z.array(z.string()),
  /** What the user offers, in the words they would use with a stranger. */
  offer: z.string().optional(),
  /** Results, clients or credentials a draft may mention. Nothing else about the user's work may be claimed. */
  proof: z.string().optional(),
  /** Fields filled in by a guess. Drafts leave them out until the user confirms them on the Voice page. */
  unconfirmed: z.array(z.enum(["offer", "proof"])).optional(),
});
export type VoiceNotes = z.infer<typeof VoiceNotesSchema>;

export const VoiceExampleSchema = z.object({
  subject: z.string().optional(),
  body: z.string(),
  to: z.string().optional(),
  sentAt: z.string().optional(),
  gmailMessageId: z.string().optional(),
  /** "edited": a draft the user rewrote before approving it (their own words). */
  source: z.enum(["gmail", "pasted", "edited"]),
});
export type VoiceExample = z.infer<typeof VoiceExampleSchema>;

/** D3: result of the quality check. */
export const QualityResultSchema = z.object({
  pass: z.boolean(),
  reasons: z.array(z.string()),
  attempts: z.number().int().optional(),
});
export type QualityResult = z.infer<typeof QualityResultSchema>;

/** Computed once per research run. */
export type RunContext = {
  excludedDomains: string[];
  excludedCompanies: string[];
  rejectionReasons: string[];
  /** Leads the user marked a good fit, as "Company: their note". Missing in runs made before lead feedback. */
  likedLeads?: string[];
  /** The user's client list, for finding companies like them. Missing in runs made before 28 Dec 2026. */
  clients?: ClientForResearch[];
  /** Searches that ended because the model could not be reached. */
  brokenSearches?: number;
};

export type ClientForResearch = { company: string; about: string | null; relation: ClientRelation; work: string | null };

/** R2: one line of "About {name}". Sourced lines carry a search result URL; inferred lines are marked guess. */
export const AboutLineSchema = z.object({
  text: z.string().min(1),
  url: z.string().nullable(),
  date: z.string().nullable(),
  guess: z.boolean(),
});
export type AboutLine = z.infer<typeof AboutLineSchema>;
