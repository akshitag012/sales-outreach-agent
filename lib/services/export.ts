import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { reasonOf } from "@/lib/claims";
import { evidence, leads, messages, type LeadStatus } from "@/db/schema";

/** One line per fact: "text (url, date)", or "Guess: text". */
export function formatAbout(about: { text: string; url: string | null; date: string | null; guess: boolean }[] | null) {
  return (about ?? [])
    .map((a) => (a.guess ? `Guess: ${a.text}` : `${a.text} (${[a.url, a.date].filter(Boolean).join(", ")})`))
    .join("\n");
}

/** E1: every column in R2 plus status and dates, and the columns QShala's sheet used. */
export const CSV_COLUMNS = [
  "company",
  "website",
  "stakeholder_name",
  "title",
  "email",
  "email_source",
  "linkedin_url",
  "linkedin_source",
  "about",
  "reason",
  "reason_guess",
  "reason_url",
  "reason_date",
  "sub_persona",
  "fit_score",
  "no_recent_signal",
  "sources",
  "outreach_status",
  "current_step",
  "next_step",
  "outreach_draft",
  "follow_up_message",
  "last_outreach_at",
  "next_touch_at",
  "out_of_office_until",
  "rejected_reason",
  "created_at",
] as const;

const NEXT_STEP: Record<LeadStatus, string> = {
  not_contacted: "Draft first outreach",
  drafted: "Review draft",
  approved: "Send the Gmail draft or LinkedIn message",
  sent: "Wait for reply",
  follow_up_needed: "Draft follow up",
  replied: "Reply to the lead",
  closed: "None",
  rejected: "None",
};

const text = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v));

function cell(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The header and one row per lead. The CSV and the Google Sheet share it, so they hold the same columns. */
export async function leadRows(db: Db, userId: string): Promise<string[][]> {
  const rows = await db.query.leads.findMany({ where: eq(leads.userId, userId), orderBy: desc(leads.createdAt) });
  const ids = rows.map((r) => r.id);
  const ev = ids.length
    ? await db
        .select()
        .from(evidence)
        .where(and(eq(evidence.userId, userId), inArray(evidence.leadId, ids)))
    : [];
  const msgs = ids.length
    ? await db
        .select()
        .from(messages)
        .where(and(eq(messages.userId, userId), inArray(messages.leadId, ids)))
        .orderBy(asc(messages.createdAt))
    : [];
  const lines: string[][] = [[...CSV_COLUMNS]];
  for (const l of rows) {
    const mine = msgs.filter((m) => m.leadId === l.id && m.status !== "superseded" && m.status !== "rejected");
    const first = mine.filter((m) => m.stepNumber === 0).at(-1);
    const follow = mine.filter((m) => m.stepNumber > 0).at(-1);
    const values: Record<(typeof CSV_COLUMNS)[number], unknown> = {
      company: l.company,
      website: l.website,
      stakeholder_name: l.stakeholderName,
      title: l.title,
      email: l.email,
      email_source: l.emailSource,
      linkedin_url: l.linkedinUrl ?? (l.about ? "LinkedIn not found" : ""),
      linkedin_source: l.linkedinSource,
      about: formatAbout(l.about),
      reason: reasonOf(l).fact,
      reason_guess: reasonOf(l).guess,
      reason_url: l.reasonUrl,
      reason_date: l.reasonDate,
      sub_persona: l.subPersona,
      fit_score: l.fitScore,
      no_recent_signal: l.noRecentSignal ? "yes" : "no",
      sources: ev.filter((e) => e.leadId === l.id).map((e) => e.url).join(" "),
      outreach_status: l.outreachStatus,
      current_step: l.currentStep,
      next_step: NEXT_STEP[l.outreachStatus],
      outreach_draft: first ? (first.approvedText ?? first.generatedText) : "",
      follow_up_message: follow ? (follow.approvedText ?? follow.generatedText) : "",
      last_outreach_at: l.lastOutreachAt,
      next_touch_at: l.nextTouchAt,
      out_of_office_until: l.oooUntil,
      rejected_reason: l.rejectedReason,
      created_at: l.createdAt,
    };
    lines.push(CSV_COLUMNS.map((c) => text(values[c])));
  }
  return lines;
}

export async function leadsCsv(db: Db, userId: string): Promise<string> {
  return (await leadRows(db, userId)).map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
