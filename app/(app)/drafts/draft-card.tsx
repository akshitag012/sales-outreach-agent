"use client";

import { useState, useTransition } from "react";
import { Dictate } from "@/components/dictate";
import { Badge, Button, inputClass } from "@/components/ui";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { wordCount } from "@/lib/text";
import type { AboutLine } from "@/lib/types";
import { AboutPerson, LinkedInLink } from "@/components/person-about";
import { approveAction, draftLeadsAction, feedbackAction, rejectDraftAction, skipAction } from "./actions";

export type ChannelDraft = {
  messageId: string;
  channel: "email" | "linkedin";
  stepNumber: number;
  subject: string | null;
  body: string;
  flaggedReasons: string[] | null;
  /** Dates that have passed but are written as still to come. */
  timing: string[];
  /** Set while a new draft replaces this one; error is why the last try failed. */
  redraft: { error: string | null } | null;
};

export type LeadDraftsProps = {
  lead: {
    id: string;
    company: string;
    stakeholderName: string | null;
    title: string | null;
    email: string | null;
    linkedinUrl: string | null;
    about: AboutLine[] | null;
    reason: string | null;
    reasonUrl: string | null;
  };
  drafts: ChannelDraft[];
  /** Other channels for this lead that are already approved or sent, for context. */
  done: { channel: "email" | "linkedin"; status: string }[];
};

/** One card per lead: its profile, then an editor for each channel's draft (email, LinkedIn, or both). */
export function LeadDrafts({ lead, drafts, done }: LeadDraftsProps) {
  const both = drafts.length > 1;
  const [tab, setTab] = useState<"email" | "linkedin">(drafts[0]!.channel);
  return (
    <article className="rounded-lg border border-zinc-200 bg-white p-5" data-testid="draft-card" data-company={lead.company}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-zinc-900">{lead.company}</h3>
          <p className="text-sm text-zinc-600">
            {lead.stakeholderName}
            {lead.title ? `, ${lead.title}` : ""}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {lead.email && <span className="text-zinc-600">{lead.email}</span>}
            <LinkedInLink url={lead.linkedinUrl} about={lead.about} />
            {done.map((d) => (
              <Badge key={d.channel} tone="green">
                {d.channel === "email" ? "Email" : "LinkedIn"} {d.status}
              </Badge>
            ))}
          </div>
          <div className="mt-2 max-w-2xl">
            <AboutPerson name={lead.stakeholderName} about={lead.about} />
          </div>
          {lead.reason && (
            <p className="mt-2 max-w-2xl text-xs text-zinc-500">
              {lead.reason}{" "}
              {lead.reasonUrl && (
                <a href={lead.reasonUrl} target="_blank" rel="noreferrer" className="underline">
                  Source
                </a>
              )}
            </p>
          )}
        </div>
        <Badge>{drafts[0]!.stepNumber === 0 ? "First outreach" : `Follow up ${drafts[0]!.stepNumber}`}</Badge>
      </header>

      {both && (
        <>
          <p className="mb-3 text-xs text-zinc-500">
            This lead has an email and a LinkedIn profile. Approve either or both, and skip the one you don&apos;t want.
          </p>
          <div role="tablist" aria-label={`Drafts for ${lead.company}`} className="mb-3 flex gap-1 border-b border-zinc-200">
            {drafts.map((d) => (
              <button
                key={d.channel}
                type="button"
                role="tab"
                aria-selected={tab === d.channel}
                onClick={() => setTab(d.channel)}
                className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${
                  tab === d.channel ? "border-zinc-900 font-medium text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {d.channel === "email" ? "Email" : "LinkedIn"}
              </button>
            ))}
          </div>
        </>
      )}

      {drafts.map((d) => (
        // Inactive tabs stay mounted (hidden) so unsaved edits survive switching.
        <div key={d.messageId} hidden={both && tab !== d.channel} role={both ? "tabpanel" : undefined}>
          {d.redraft ? (
            <Redrafting d={d} error={d.redraft.error} lead={lead} />
          ) : (
            <ChannelEditor d={d} company={lead.company} canSkip={both || done.length > 0} />
          )}
        </div>
      ))}

      <details className="mt-4 border-t border-zinc-100 pt-3 text-sm">
        <summary className="cursor-pointer text-zinc-600 underline">Reject lead</summary>
        <form action={rejectDraftAction} className="mt-2 flex flex-wrap gap-2">
          <input type="hidden" name="messageId" value={drafts[0]!.messageId} />
          <Dictate className="w-80">
            <input name="reason" required placeholder="Why is this lead a bad fit?" aria-label={`Reason for rejecting ${lead.company}`} className={inputClass} />
          </Dictate>
          <Button type="submit" variant="secondary">Reject</Button>
        </form>
      </details>
    </article>
  );
}

/** Holds a channel's place while its new draft is written, with the old text for reference. */
function Redrafting({ d, error, lead }: { d: ChannelDraft; error: string | null; lead: LeadDraftsProps["lead"] }) {
  return (
    <section className="rounded-md border border-zinc-100 p-3" data-testid={`redrafting-${d.channel}`}>
      <div className="mb-2 flex items-center gap-2">
        <Badge tone="blue">{d.channel === "email" ? "Email" : "LinkedIn"}</Badge>
      </div>
      {error ? (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md bg-red-50 p-2 text-sm text-red-800" role="alert">
          <span>{error}</span>
          <form action={draftLeadsAction}>
            <input type="hidden" name="leadId" value={lead.id} />
            <button className="underline" aria-label={`Try again for ${lead.company}`}>Try again</button>
          </form>
        </div>
      ) : (
        <p className="mb-3 text-sm text-zinc-700" role="status">
          Writing a new draft...
        </p>
      )}
      <p className="text-xs text-zinc-500">Previous draft</p>
      <p className="whitespace-pre-wrap text-sm text-zinc-400">{d.subject ? `${d.subject}\n\n${d.body}` : d.body}</p>
    </section>
  );
}

function ChannelEditor({ d, company, canSkip }: { d: ChannelDraft; company: string; canSkip: boolean }) {
  const [subject, setSubject] = useState(d.subject ?? "");
  const [body, setBody] = useState(d.body);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const email = d.channel === "email";
  const name = email ? "Email" : "LinkedIn";
  const edited = body !== d.body || (email && subject !== (d.subject ?? ""));
  const words = wordCount(body);
  const over = email ? words >= EMAIL_MAX_WORDS : body.length >= LINKEDIN_MAX_CHARS;

  const run = (fn: () => Promise<{ error?: string } | void>) =>
    start(async () => {
      setError(undefined);
      const res = await fn();
      if (res && res.error) setError(res.error);
    });

  return (
    <section className="rounded-md border border-zinc-100 p-3" data-testid={`draft-${d.channel}`}>
      <div className="mb-2 flex items-center gap-2">
        <Badge tone="blue">{name}</Badge>
        {d.flaggedReasons && <Badge tone="amber">Flagged</Badge>}
      </div>
      {d.flaggedReasons && (
        <div className="mb-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="flag-reasons">
          The quality check failed twice. Check these before approving:
          <ul className="mt-1 list-disc pl-5">
            {d.flaggedReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      {d.timing.length > 0 && (
        <div className="mb-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="timing-warning">
          {d.timing.join(" ")}
        </div>
      )}
      {email && (
        <Dictate className="mb-2">
          <input className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} aria-label={`Subject for ${company}`} />
        </Dictate>
      )}
      <Dictate>
        <textarea
          className={inputClass}
          rows={email ? 9 : 5}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          aria-label={email ? `Email for ${company}` : `LinkedIn message for ${company}`}
        />
      </Dictate>
      <p className={`mt-1 text-xs ${over ? "text-red-700" : "text-zinc-500"}`} data-testid="draft-length">
        {email ? `${words} of ${EMAIL_MAX_WORDS} words` : `${body.length} of ${LINKEDIN_MAX_CHARS} characters`}
      </p>
      {error && <p className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-800">{error}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" disabled={pending} onClick={() => run(() => approveAction({ messageId: d.messageId, subject: email ? subject : null, body }))}>
          {email ? (edited ? "Save edits and create Gmail draft" : "Approve and create Gmail draft") : edited ? "Save edits and approve" : "Approve"}
        </Button>
        {canSkip && (
          <button type="button" className="text-sm text-zinc-600 underline" disabled={pending} onClick={() => run(() => skipAction({ messageId: d.messageId }))}>
            Skip {name}
          </button>
        )}
      </div>

      <div className="mt-3 flex gap-2 border-t border-zinc-100 pt-3">
        <Dictate className="flex-1">
          <input
            className={inputClass}
            placeholder="Feedback, for example: shorter, no greeting"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            aria-label={email ? `Email feedback for ${company}` : `LinkedIn feedback for ${company}`}
          />
        </Dictate>
        <Button
          type="button"
          variant="secondary"
          disabled={pending || !feedback.trim()}
          onClick={() =>
            run(async () => {
              const res = await feedbackAction({ messageId: d.messageId, text: feedback });
              if (!res.error) setFeedback("");
              return res;
            })
          }
        >
          Redraft with feedback
        </Button>
      </div>
    </section>
  );
}
