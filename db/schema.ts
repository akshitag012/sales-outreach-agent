import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  AboutLine,
  BuildStep,
  ClientMatch,
  CompanyProfile,
  DocumentFindings,
  RunContext,
  GapQuestion,
  IcpRevision,
  IcpSample,
  IcpSections,
  QualityResult,
  VoiceExample,
  VoiceNotes,
} from "@/lib/types";
import { SIGNALS } from "@/lib/signals";
import { CLIENT_EVIDENCE, CLIENT_RELATIONS, DOCUMENT_KINDS } from "@/lib/types";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const userId = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

/** One row per workspace (A1). */
export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  /** The sender's name, from Google sign in or Settings. Drafts sign off with it. */
  name: text("name"),
  /** Optional sign off appended to every email draft, for example "Ananya Rao\nCorporate Partnerships". */
  signature: text("signature"),
  timeZone: text("time_zone").notNull().default("UTC"),
  /** R8: the user's own enrichment provider and key (encrypted). */
  enrichmentProvider: text("enrichment_provider", {
    enum: ["apollo", "hunter"],
  }),
  enrichmentKeyEnc: text("enrichment_key_enc"),
  /** R1: leads per run, 5 to 25. */
  leadTarget: integer("lead_target").notNull().default(5),
  dailyRunEnabled: boolean("daily_run_enabled").notNull().default(false),
  /** T5: email the daily digest from the user's own Gmail to themselves. Off until the user opts in. */
  digestEmailEnabled: boolean("digest_email_enabled").notNull().default(false),
  /** The one-time offer on Home has been answered (yes or no). */
  digestEmailOffered: boolean("digest_email_offered").notNull().default(false),
  /** When the 9 AM daily job last ran for this user, so the hourly scheduler runs it once a day. */
  lastDailyAt: timestamp("last_daily_at", { withTimezone: true }),
  /** Client discovery job state (I1). */
  discoveryStatus: text("discovery_status", { enum: ["idle", "running", "done", "failed"] })
    .notNull()
    .default("idle"),
  discoveryError: text("discovery_error"),
  /** What the user said to look for in their mail, such as one line of business among several. */
  discoveryFocus: text("discovery_focus"),
  discoveredAt: timestamp("discovered_at", { withTimezone: true }),
  /** Set on a workspace an admin made for a client who has not signed in: the admin's user ID. */
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Encrypted OAuth tokens for Gmail and Calendar (A2, A3). */
export const googleConnections = pgTable(
  "google_connections",
  {
    id: id(),
    userId: userId(),
    googleEmail: text("google_email"),
    scopes: text("scopes").notNull(),
    /** E2: the spreadsheet the app created in this account's Drive for lead exports. */
    leadsSheetId: text("leads_sheet_id"),
    accessTokenEnc: text("access_token_enc").notNull(),
    refreshTokenEnc: text("refresh_token_enc"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("google_connections_user_idx").on(t.userId)],
);

/** Output of client discovery (I1, I2). */
export const clients = pgTable(
  "clients",
  {
    id: id(),
    userId: userId(),
    company: text("company").notNull(),
    domain: text("domain"),
    /** The first five come from the email scan, the rest from the quick setup. */
    evidenceType: text("evidence_type", { enum: CLIENT_EVIDENCE }).notNull(),
    /** Gmail message ID or Calendar event ID, a setup_documents ID, or "notes", "website", "user", "suggested". */
    evidenceRef: text("evidence_ref").notNull(),
    evidenceUrl: text("evidence_url"),
    /** What the evidence shows. From a document or notes, the words themselves. */
    evidenceNote: text("evidence_note"),
    kept: boolean("kept").notNull().default(true),
    /** Works with them now, is in talks, did in the past, or "example": the kind of company to find more of. */
    relation: text("relation", { enum: CLIENT_RELATIONS }).notNull().default("current"),
    /** What the company is, in a few words: "Quick service restaurant chain". Safe to use in a message without the name. */
    about: text("about"),
    /** What the user does or did for them. */
    work: text("work"),
    /** Drafts may name this client. Off until the user says so. */
    nameable: boolean("nameable").notNull().default(false),
    /** The user typed or changed this row, so a new scan or build leaves it as it is. */
    edited: boolean("edited").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("clients_user_idx").on(t.userId)],
);

/** The quick setup (/outreach/start): what the user put in, and how far the build of the client list and profile is. */
export const quickSetups = pgTable(
  "quick_setups",
  {
    id: id(),
    userId: userId(),
    /** The company the leads are for. */
    company: text("company"),
    website: text("website"),
    /** Free text: discussions, clients, anything the user knows. */
    notes: text("notes"),
    /** Also look for clients in the connected Gmail and Calendar. */
    useEmail: boolean("use_email").notNull().default(false),
    status: text("status", { enum: ["idle", "building", "ready", "failed"] }).notNull().default("idle"),
    progress: jsonb("progress").$type<BuildStep[]>().notNull().default([]),
    error: text("error"),
    /** What the company sells, in one sentence. Copied to the voice notes when the user starts the search. */
    offer: text("offer"),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    builtAt: timestamp("built_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("quick_setups_user_idx").on(t.userId)],
);

const bytea = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

/** Files added in the quick setup. Office files and text arrive as text; a PDF's bytes are dropped once it is read. */
export const setupDocuments = pgTable(
  "setup_documents",
  {
    id: id(),
    userId: userId(),
    name: text("name").notNull(),
    kind: text("kind", { enum: DOCUMENT_KINDS }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    text: text("text"),
    data: bytea("data"),
    status: text("status", { enum: ["uploading", "ready", "reading", "read", "failed"] }).notNull().default("ready"),
    /** What the model read in it. */
    found: jsonb("found").$type<DocumentFindings>(),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("setup_documents_user_idx").on(t.userId)],
);

/** Six ICP sections with evidence references (I3, I4, I6). */
export const icpVersions = pgTable(
  "icp_versions",
  {
    id: id(),
    userId: userId(),
    version: integer("version").notNull(),
    sections: jsonb("sections").$type<IcpSections>().notNull(),
    gapQuestions: jsonb("gap_questions").$type<GapQuestion[]>().notNull().default([]),
    source: text("source", { enum: ["discovery", "questionnaire", "setup"] }).notNull(),
    /** A draft is the unsaved output of the ICP step (version 0, at most one per user). */
    status: text("status", { enum: ["draft", "saved"] }).notNull().default("saved"),
    isCurrent: boolean("is_current").notNull().default(false),
    /** Sample companies this version would pick, with the user's thumbs up or down. */
    samples: jsonb("samples").$type<IcpSample[]>(),
    /** On a draft redrafted from feedback: the version it started from and a summary of the change. */
    revision: jsonb("revision").$type<IcpRevision>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("icp_versions_user_idx").on(t.userId),
    uniqueIndex("icp_versions_user_version_idx").on(t.userId, t.version),
  ],
);

/** Voice used for drafting (V1, V2, V3). */
export const voiceProfiles = pgTable(
  "voice_profiles",
  {
    id: id(),
    userId: userId(),
    mode: text("mode", { enum: ["learned", "hook", "starter"] }).notNull(),
    notes: jsonb("notes").$type<VoiceNotes | null>(),
    examples: jsonb("examples").$type<VoiceExample[]>().notNull().default([]),
    hookText: text("hook_text"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("voice_profiles_user_idx").on(t.userId)],
);

/** Follow up strategy, steps 1 to 3 (V4). */
export const sequenceSteps = pgTable(
  "sequence_steps",
  {
    id: id(),
    userId: userId(),
    stepNumber: integer("step_number").notNull(),
    purpose: text("purpose").notNull(),
    delayDays: integer("delay_days").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("sequence_steps_user_step_idx").on(t.userId, t.stepNumber)],
);

/** One row per research run (R1, I6). */
export const researchRuns = pgTable(
  "research_runs",
  {
    id: id(),
    userId: userId(),
    icpVersionId: uuid("icp_version_id").references(() => icpVersions.id, {
      onDelete: "set null",
    }),
    status: text("status", {
      enum: ["queued", "running", "completed", "stopped_cost_cap", "failed"],
    })
      .notNull()
      .default("queued"),
    trigger: text("trigger", { enum: ["manual", "daily"] }).notNull().default("manual"),
    leadTarget: integer("lead_target").notNull().default(5),
    leadsCompleted: integer("leads_completed").notNull().default(0),
    /** Lead attempts, including ones discarded by validation. */
    attempts: integer("attempts").notNull().default(0),
    /** Exclusions and rejection reasons computed once at the start of the run (R3, R7). */
    context: jsonb("context").$type<RunContext | null>(),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" })
      .notNull()
      .default(0),
    costCapUsd: numeric("cost_cap_usd", { precision: 10, scale: 4, mode: "number" })
      .notNull()
      .default(2),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("research_runs_user_idx").on(t.userId)],
);

export const LEAD_STATUSES = [
  "not_contacted",
  "drafted",
  "approved",
  "sent",
  "follow_up_needed",
  "replied",
  "closed",
  "rejected",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** The leads table shown to the user (R2). */
export const leads = pgTable(
  "leads",
  {
    id: id(),
    userId: userId(),
    runId: uuid("run_id").references(() => researchRuns.id, { onDelete: "set null" }),
    company: text("company").notNull(),
    domain: text("domain"),
    website: text("website"),
    stakeholderName: text("stakeholder_name"),
    title: text("title"),
    email: text("email"),
    /** R4: "apollo", "hunter", the URL of the public page, or "user" when the user typed it in. Required when email is set. */
    emailSource: text("email_source"),
    linkedinUrl: text("linkedin_url"),
    /** R5: where the LinkedIn URL came from: the matching web search result's title, or "apollo". */
    linkedinSource: text("linkedin_source"),
    /** R2: "About {name}", 2 to 4 lines with sources. Null when the profile step has not run (older leads). */
    about: jsonb("about").$type<AboutLine[]>(),
    /** What the company does. Null until the lookup has run, or when it found nothing. */
    companyProfile: jsonb("company_profile").$type<CompanyProfile>(),
    /** Set while the company lookup is queued or running; cleared when it finishes. */
    companyRequestedAt: timestamp("company_requested_at", { withTimezone: true }),
    /** When the lookup last finished, with or without a result. */
    companyCheckedAt: timestamp("company_checked_at", { withTimezone: true }),
    /** What the source at reasonUrl reported. */
    reason: text("reason"),
    /** The kind of news the reason is, named by the company lookup. Null: read it from the words (lib/signals.ts). */
    reasonKind: text("reason_kind", { enum: SIGNALS }),
    /** Why this company suits this user: the client it is like. Null until it has been compared with the client list. */
    clientMatch: jsonb("client_match").$type<ClientMatch>(),
    /** What the app concluded from it. Shown as Guess and never stated as fact in a draft. */
    reasonGuess: text("reason_guess"),
    reasonUrl: text("reason_url"),
    reasonDate: date("reason_date"),
    subPersona: text("sub_persona"),
    fitScore: integer("fit_score"),
    /** R6 */
    noRecentSignal: boolean("no_recent_signal").notNull().default(false),
    outreachStatus: text("outreach_status", { enum: LEAD_STATUSES })
      .notNull()
      .default("not_contacted"),
    /** Highest sequence step sent so far: 0 is the first outreach. */
    currentStep: integer("current_step").notNull().default(0),
    lastOutreachAt: timestamp("last_outreach_at", { withTimezone: true }),
    nextTouchAt: timestamp("next_touch_at", { withTimezone: true }),
    rejectedReason: text("rejected_reason"),
    /** T6b: first day back, from an out of office reply or set by the user. No drafts or follow ups before it. */
    oooUntil: date("ooo_until"),
    /** False when the reply gave no date and the default wait was used. */
    oooStated: boolean("ooo_stated").notNull().default(false),
    /** When the last out of office reply handled for this lead arrived, so each one is applied once. */
    oooSeenAt: timestamp("ooo_seen_at", { withTimezone: true }),
    /** Set while a draft job is queued for this lead; cleared when it finishes. */
    draftRequestedAt: timestamp("draft_requested_at", { withTimezone: true }),
    /** Why the last drafting attempt failed, shown to the user. */
    draftError: text("draft_error"),
    /** The user's verdict on the lead itself: "good" feeds the next run as an example to find more of. */
    fitFeedback: text("fit_feedback", { enum: ["good", "bad"] }),
    /** Why the user liked or disliked the lead, in their words or a picked reason. */
    fitNote: text("fit_note"),
    /** A person the user and the lead both know, typed in by the user. Drafts may mention them. */
    warmIntro: text("warm_intro"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("leads_user_idx").on(t.userId)],
);

/** Sources behind each lead. */
export const evidence = pgTable(
  "evidence",
  {
    id: id(),
    userId: userId(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    publishedOn: date("published_on"),
    quote: text("quote"),
    kind: text("kind", {
      enum: ["reason", "company", "stakeholder", "email", "linkedin", "other"],
    }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("evidence_user_idx").on(t.userId), index("evidence_lead_idx").on(t.leadId)],
);

export const MESSAGE_STATUSES = [
  "drafted",
  "flagged",
  "approved",
  "rejected",
  "sent",
  "superseded",
] as const;

/** Every draft and its outcome (D1 to D7, T1 to T4). */
export const messages = pgTable(
  "messages",
  {
    id: id(),
    userId: userId(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: ["email", "linkedin"] }).notNull(),
    stepNumber: integer("step_number").notNull().default(0),
    toEmail: text("to_email"),
    subject: text("subject"),
    generatedText: text("generated_text").notNull(),
    approvedText: text("approved_text"),
    editDistance: integer("edit_distance"),
    quality: jsonb("quality").$type<QualityResult | null>(),
    status: text("status", { enum: MESSAGE_STATUSES }).notNull().default("drafted"),
    gmailDraftId: text("gmail_draft_id"),
    gmailMessageId: text("gmail_message_id"),
    gmailThreadId: text("gmail_thread_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("messages_user_idx").on(t.userId), index("messages_lead_idx").on(t.leadId)],
);

/** User feedback reused in prompts (D6). */
export const feedbackNotes = pgTable(
  "feedback_notes",
  {
    id: id(),
    userId: userId(),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("feedback_notes_user_idx").on(t.userId)],
);

/** Cost and audit trail for every LLM call. */
export const llmCalls = pgTable(
  "llm_calls",
  {
    id: id(),
    userId: userId(),
    runId: uuid("run_id").references(() => researchRuns.id, { onDelete: "set null" }),
    step: text("step").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    webSearches: integer("web_searches").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 10, scale: 6, mode: "number" })
      .notNull()
      .default(0),
    ok: boolean("ok").notNull().default(true),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("llm_calls_user_idx").on(t.userId)],
);

/** Audit log of user and system actions. */
export const events = pgTable(
  "events",
  {
    id: id(),
    userId: userId(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("events_user_idx").on(t.userId), index("events_type_idx").on(t.type)],
);

/** Every table that holds per-user rows. Delete all my data walks this list. */
/** The user's own LinkedIn connections, uploaded from LinkedIn's data export. Used to show warm paths to a lead. */
export const connections = pgTable(
  "connections",
  {
    id: id(),
    userId: userId(),
    fullName: text("full_name").notNull(),
    company: text("company"),
    /** Lower case company name without suffixes such as Pvt Ltd, for matching against leads. */
    companyKey: text("company_key"),
    position: text("position"),
    email: text("email"),
    profileUrl: text("profile_url"),
    connectedOn: date("connected_on"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("connections_user_company_idx").on(t.userId, t.companyKey)],
);

/**
 * A private address and password for one client workspace, so a client can work on their leads without an account. The row
 * goes when the link is turned off. `version` goes up with each new password, which ends every visit that is still open.
 */
export const clientLinks = pgTable("client_links", {
  id: id(),
  userId: userId().unique(),
  /** The last part of the address: the client's name and 10 random characters. */
  slug: text("slug").notNull().unique(),
  /** scrypt, never the password itself. */
  passwordHash: text("password_hash").notNull(),
  version: integer("version").notNull().default(1),
  /** Wrong passwords in a row. At the limit the link is locked for a while. */
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const userOwnedTables = [
  connections,
  events,
  llmCalls,
  feedbackNotes,
  messages,
  evidence,
  leads,
  researchRuns,
  sequenceSteps,
  voiceProfiles,
  icpVersions,
  clients,
  setupDocuments,
  quickSetups,
  googleConnections,
  clientLinks,
] as const;

