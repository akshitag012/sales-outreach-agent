"use client";

import { useState, useTransition } from "react";
import { Badge, Button, inputClass } from "@/components/ui";
import { wordCount } from "@/lib/text";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { approveAction, feedbackAction, rejectDraftAction } from "./actions";

export type DraftCardProps = {
  messageId: string;
  channel: "email" | "linkedin";
  stepNumber: number;
  subject: string | null;
  body: string;
  flaggedReasons: string[] | null;
  lead: {
    company: string;
    stakeholderName: string | null;
    title: string | null;
    email: string | null;
    linkedinUrl: string | null;
    reason: string | null;
    reasonUrl: string | null;
  };
};

export function DraftCard(p: DraftCardProps) {
  const [subject, setSubject] = useState(p.subject ?? "");
  const [body, setBody] = useState(p.body);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const edited = body !== p.body || (p.channel === "email" && subject !== (p.subject ?? ""));
  const words = wordCount(body);
  const over = p.channel === "email" ? words >= EMAIL_MAX_WORDS : body.length >= LINKEDIN_MAX_CHARS;

  const approve = () =>
    start(async () => {
      setError(undefined);
      const res = await approveAction({ messageId: p.messageId, subject: p.channel === "email" ? subject : null, body });
      if (res.error) setError(res.error);
    });
  const sendFeedback = () =>
    start(async () => {
      setError(undefined);
      const res = await feedbackAction({ messageId: p.messageId, text: feedback });
      if (res.error) setError(res.error);
      else setFeedback("");
    });

  return (
    <article className="rounded-lg border border-zinc-200 bg-white p-5" data-testid="draft-card" data-company={p.lead.company}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-zinc-900">{p.lead.company}</h3>
          <p className="text-sm text-zinc-600">
            {p.lead.stakeholderName}
            {p.lead.title ? `, ${p.lead.title}` : ""} · {p.channel === "email" ? p.lead.email : "LinkedIn"}
          </p>
          {p.lead.reason && (
            <p className="mt-1 max-w-2xl text-xs text-zinc-500">
              {p.lead.reason}{" "}
              {p.lead.reasonUrl && (
                <a href={p.lead.reasonUrl} target="_blank" rel="noreferrer" className="underline">
                  Source
                </a>
              )}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Badge tone="blue">{p.channel === "email" ? "Email" : "LinkedIn"}</Badge>
          <Badge>{p.stepNumber === 0 ? "First outreach" : `Follow up ${p.stepNumber}`}</Badge>
          {p.flaggedReasons && <Badge tone="amber">Flagged</Badge>}
        </div>
      </header>

      {p.flaggedReasons && (
        <div className="mb-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="flag-reasons">
          The quality check failed twice. Check these before approving:
          <ul className="mt-1 list-disc pl-5">
            {p.flaggedReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {p.channel === "email" && (
        <input className={`${inputClass} mb-2`} value={subject} onChange={(e) => setSubject(e.target.value)} aria-label={`Subject for ${p.lead.company}`} />
      )}
      <textarea
        className={inputClass}
        rows={p.channel === "email" ? 9 : 4}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        aria-label={`Message for ${p.lead.company}`}
      />
      <p className={`mt-1 text-xs ${over ? "text-red-700" : "text-zinc-500"}`} data-testid="draft-length">
        {p.channel === "email" ? `${words} of ${EMAIL_MAX_WORDS} words` : `${body.length} of ${LINKEDIN_MAX_CHARS} characters`}
      </p>

      {error && <p className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-800">{error}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={approve} disabled={pending}>
          {p.channel === "email" ? (edited ? "Save edits and create Gmail draft" : "Approve and create Gmail draft") : edited ? "Save edits and approve" : "Approve"}
        </Button>
        <details className="text-sm">
          <summary className="cursor-pointer text-zinc-600 underline">Reject lead</summary>
          <form action={rejectDraftAction} className="mt-2 flex gap-2">
            <input type="hidden" name="messageId" value={p.messageId} />
            <input name="reason" required placeholder="Why is this lead a bad fit?" aria-label={`Reason for rejecting ${p.lead.company}`} className={`${inputClass} w-64`} />
            <Button type="submit" variant="secondary">Reject</Button>
          </form>
        </details>
      </div>

      <div className="mt-4 flex gap-2 border-t border-zinc-100 pt-3">
        <input
          className={inputClass}
          placeholder="Feedback for this and future drafts, for example: shorter, no greeting, mention our pricing page"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          aria-label={`Feedback for ${p.lead.company}`}
        />
        <Button type="button" variant="secondary" onClick={sendFeedback} disabled={pending || !feedback.trim()}>
          Redraft with feedback
        </Button>
      </div>
    </article>
  );
}
