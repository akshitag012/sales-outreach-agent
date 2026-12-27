"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { chromePrompt } from "@/lib/chrome-prompt";
import { reasonOf } from "@/lib/claims";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { wordCount } from "@/lib/text";
import type { AboutLine } from "@/lib/types";
import { approveAction, draftLeadsAction, feedbackAction, markSentAction, skipAction } from "../../(app)/drafts/actions";
import { inboxContactsAction, likeLeadAction, rejectLeadAction, warmIntroAction } from "../actions";

export type CardLead = {
  id: string;
  company: string;
  website: string | null;
  stakeholderName: string | null;
  title: string | null;
  email: string | null;
  linkedinUrl: string | null;
  about: AboutLine[] | null;
  reason: string | null;
  reasonGuess: string | null;
  reasonUrl: string | null;
  reasonDate: string | null;
  fitFeedback: "good" | "bad" | null;
  fitNote: string | null;
  warmIntro: string | null;
  draftError: string | null;
};

export type CardMessage = {
  id: string;
  channel: "email" | "linkedin";
  stepNumber: number;
  subject: string | null;
  body: string;
  status: "drafted" | "flagged" | "approved";
  flagged: string[];
};

export type CardProps = {
  index: number;
  isNew: boolean;
  state: "ready" | "writing" | "failed" | "not_drafted" | "approved";
  lead: CardLead;
  messages: CardMessage[];
  warm: { fullName: string; position: string | null; connectedOn: string | null }[];
  hasConnections: boolean;
  gmailConnected: boolean;
  actingAs: boolean;
};

const CHANNEL = { email: "Email", linkedin: "LinkedIn" } as const;
const step = (n: number) => (n === 0 ? "First message" : `Follow up ${n}`);

export function LeadCard(p: CardProps) {
  const { lead } = p;
  const { fact, guess } = reasonOf(lead);
  const first = lead.stakeholderName?.split(" ")[0] ?? "them";
  return (
    <article className="lead" data-testid="lead-card" data-company={lead.company} id={`lead-${lead.id}`}>
      <div className="lead-main">
        <div className="lead-meta mono">
          <span className="lead-num">{String(p.index + 1).padStart(2, "0")}</span>
          {p.isNew && <span data-testid="new-today">New today</span>}
          {p.messages[0] && p.messages[0].stepNumber > 0 && <span>{step(p.messages[0].stepNumber)}</span>}
          {lead.warmIntro && <span className="blue">Warm: {lead.warmIntro}</span>}
        </div>
        <h2>{lead.company}</h2>
        {lead.stakeholderName && (
          <p className="person">
            <strong>{lead.stakeholderName}</strong>
            {lead.title ? `, ${lead.title}` : ""}
          </p>
        )}
        <div className="links mono-sm">
          {lead.website && (
            <a href={lead.website} target="_blank" rel="noreferrer">
              Website
            </a>
          )}
          {lead.linkedinUrl && (
            <a href={lead.linkedinUrl} target="_blank" rel="noreferrer" data-testid="linkedin-profile">
              LinkedIn profile
            </a>
          )}
          {lead.email && <span className="muted">{lead.email}</span>}
        </div>

        {(fact || guess) && (
          <div className="why">
            <p className="mono-sm muted">Why now</p>
            {fact && (
              <p className="fact" data-testid="reason-fact">
                {fact}
              </p>
            )}
            {lead.reasonUrl && (
              <p className="src mono-sm">
                <a href={lead.reasonUrl} target="_blank" rel="noreferrer">
                  Source{lead.reasonDate ? `, ${lead.reasonDate}` : ""}
                </a>
              </p>
            )}
            {guess && (
              <p className="inference" data-testid="reason-guess">
                {guess}
                <span className="guess mono-sm">Guess</span>
              </p>
            )}
          </div>
        )}

        {lead.about && lead.about.length > 0 && (
          <div className="about">
            <p className="mono-sm muted">About {first}</p>
            <ul>
              {lead.about.map((a, i) => (
                <li key={i}>
                  {a.text}
                  {a.guess ? (
                    <span className="guess mono-sm">Guess</span>
                  ) : (
                    a.url && (
                      <>
                        {" "}
                        <a href={a.url} target="_blank" rel="noreferrer" className="mono-sm">
                          Source
                        </a>
                      </>
                    )
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <Outreach {...p} />
      </div>

      <aside className="lead-side" aria-label={`Feedback and warm paths for ${lead.company}`}>
        <FitFeedback lead={lead} />
        <WarmPaths lead={lead} warm={p.warm} hasConnections={p.hasConnections} gmailConnected={p.gmailConnected} actingAs={p.actingAs} />
      </aside>
    </article>
  );
}

/** The drafts, one tab per channel. */
function Outreach(p: CardProps) {
  const [tab, setTab] = useState(p.messages[0]?.channel ?? "email");
  if (p.state === "writing") {
    return (
      <div className="msgs">
        <div className="tabpanel" data-testid="writing">
          <p className="mono-sm muted">Drafts</p>
          <p className="body" style={{ marginTop: 8 }}>
            Writing the drafts for {p.lead.company}. This takes about a minute; the page updates on its own.
          </p>
        </div>
      </div>
    );
  }
  if (p.state === "not_drafted" || p.state === "failed") {
    return (
      <div className="msgs">
        <form action={draftLeadsAction} className="tabpanel row spread">
          <input type="hidden" name="leadId" value={p.lead.id} />
          <p className="body" style={{ flex: 1, minWidth: 240 }}>
            {p.state === "failed" ? `The last draft did not work: ${p.lead.draftError}` : "No drafts for this lead yet."}
          </p>
          <button className="btn btn-primary" data-testid="write-drafts">
            {p.state === "failed" ? "Try again" : "Write drafts"}
          </button>
        </form>
      </div>
    );
  }
  const current = p.messages.find((m) => m.channel === tab) ?? p.messages[0]!;
  return (
    <div className="msgs">
      <div className="tabs" role="tablist">
        {p.messages.map((m) => (
          <button
            key={m.id}
            role="tab"
            className="tab"
            aria-selected={m.id === current.id}
            onClick={() => setTab(m.channel)}
            data-testid={`tab-${m.channel}`}
          >
            <span className={`dot ${m.status === "approved" ? "done" : "ready"}`} />
            {CHANNEL[m.channel]}
          </button>
        ))}
      </div>
      <div className="tabpanel" role="tabpanel">
        {current.status === "approved" ? (
          current.channel === "linkedin" ? (
            <LinkedInSend key={current.id} lead={p.lead} message={current} />
          ) : (
            <EmailSaved message={current} />
          )
        ) : (
          <DraftEditor key={current.id} lead={p.lead} message={current} gmailConnected={p.gmailConnected} />
        )}
      </div>
    </div>
  );
}

const TONE = ["Shorter", "More casual", "More formal", "Warmer", "Less salesy", "Lead with the reason", "Simpler words"];

function DraftEditor({ lead, message, gmailConnected }: { lead: CardLead; message: CardMessage; gmailConnected: boolean }) {
  const router = useRouter();
  const [subject, setSubject] = useState(message.subject ?? "");
  const [body, setBody] = useState(message.body);
  const [tone, setTone] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "flag"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const edited = body !== message.body || subject !== (message.subject ?? "");
  const over =
    message.channel === "linkedin" ? body.length > LINKEDIN_MAX_CHARS : wordCount(body) > EMAIL_MAX_WORDS;
  const blocked = message.channel === "email" && !gmailConnected;

  const run = (fn: () => Promise<{ error?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (r.error) setMsg({ kind: "flag", text: r.error });
      else {
        setMsg({ kind: "ok", text: ok });
        router.refresh();
      }
    });

  return (
    <div data-testid="draft-editor" data-channel={message.channel}>
      {message.flagged.length > 0 && (
        <p className="flag" data-testid="flagged" style={{ marginBottom: 16 }}>
          Check this draft before you approve it: {message.flagged.join(" ")}
        </p>
      )}
      {message.channel === "email" && (
        <>
          <label className="lbl mono-sm" htmlFor={`s-${message.id}`}>
            Subject
          </label>
          <input id={`s-${message.id}`} className="field subject" value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="draft-subject" />
          <div style={{ height: 16 }} />
        </>
      )}
      <div className="row spread" style={{ marginBottom: 8 }}>
        <label className="lbl mono-sm" htmlFor={`b-${message.id}`} style={{ margin: 0 }}>
          {message.channel === "email" ? `Email to ${lead.stakeholderName ?? lead.company}` : "LinkedIn note"}
        </label>
        <span className={`mono-sm count ${over ? "over" : ""}`} data-testid="draft-count">
          {message.channel === "linkedin" ? `${body.length} / ${LINKEDIN_MAX_CHARS}` : `${wordCount(body)} / ${EMAIL_MAX_WORDS} words`}
        </span>
      </div>
      <textarea id={`b-${message.id}`} className="field draft-body" value={body} onChange={(e) => setBody(e.target.value)} data-testid="draft-body" />
      {edited && (
        <p className="mono-sm blue" style={{ marginTop: 8 }} data-testid="teaches-voice">
          Your edits teach your voice. Later drafts follow them.
        </p>
      )}
      {blocked && (
        <p className="flag" style={{ marginTop: 12 }}>
          Connect Gmail (at the top of this page) to save emails to your drafts.
        </p>
      )}
      <div className="row" style={{ marginTop: 16 }}>
        <button
          className="btn btn-primary"
          disabled={pending || over || blocked}
          data-testid="approve"
          onClick={() =>
            run(
              () => approveAction({ messageId: message.id, subject: message.channel === "email" ? subject : null, body }),
              message.channel === "email" ? "Saved to your Gmail drafts." : "Approved. Follow the steps to send it.",
            )
          }
        >
          {message.channel === "email" ? "Approve, save to Gmail drafts" : "Approve, then send on LinkedIn"}
        </button>
        <button
          className="btn btn-quiet"
          disabled={pending}
          data-testid="skip-channel"
          onClick={() => run(() => skipAction({ messageId: message.id }), `No ${CHANNEL[message.channel]} message for this lead.`)}
        >
          Don&apos;t send on {CHANNEL[message.channel]}
        </button>
      </div>

      <div className="tone">
        <p className="mono-sm muted">Not right? Tell it what to change</p>
        <div className="chips" style={{ marginTop: 12 }}>
          {TONE.map((t) => (
            <button
              key={t}
              type="button"
              className="chip"
              aria-pressed={tone.includes(t)}
              onClick={() => setTone((v) => (v.includes(t) ? v.filter((x) => x !== t) : [...v, t]))}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12, alignItems: "stretch" }}>
          <input
            className="field"
            style={{ flex: 1, minWidth: 220 }}
            placeholder="Anything else, for example: mention their new Pune office"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="tone-note"
          />
          <button
            className="btn btn-soft"
            disabled={pending || (!tone.length && !note.trim())}
            data-testid="rewrite"
            onClick={() =>
              run(
                () => feedbackAction({ messageId: message.id, text: [...tone, note.trim()].filter(Boolean).join(". ") }),
                "Rewriting with your notes. Your notes also apply to later drafts.",
              )
            }
          >
            Rewrite
          </button>
        </div>
      </div>
      {msg && (
        <p className={msg.kind === "ok" ? "ok" : "flag"} style={{ marginTop: 16 }} role="status" data-testid="editor-status">
          {msg.text}
        </p>
      )}
    </div>
  );
}

function EmailSaved({ message }: { message: CardMessage }) {
  return (
    <div data-testid="email-saved">
      <p className="ok">The email is in your Gmail drafts. Send it from Gmail; it is marked sent here once Gmail shows it sent.</p>
      {message.subject && <p className="subject" style={{ marginTop: 16 }}>{message.subject}</p>}
      <p className="body" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>
        {message.body}
      </p>
      <a className="btn btn-line" style={{ marginTop: 16 }} href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noreferrer">
        Open Gmail drafts
      </a>
    </div>
  );
}

/**
 * T6: the user sends LinkedIn messages themselves. The app copies the text and opens the profile in a new tab;
 * it never requests or automates a LinkedIn page.
 */
function LinkedInSend({ lead, message }: { lead: CardLead; message: CardMessage }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [opened, setOpened] = useState(false);
  const [pending, start] = useTransition();
  const copy = async () => {
    await navigator.clipboard.writeText(message.body);
    setCopied(true);
  };
  return (
    <div data-testid="linkedin-send">
      <p className="mono-sm muted">Send it on LinkedIn, about 1 minute</p>
      <p className="body" style={{ marginTop: 12, whiteSpace: "pre-wrap", color: "var(--ink)" }} data-testid="linkedin-text">
        {message.body}
      </p>
      <ol className="steps">
        <li>Copy the message.</li>
        <li>Open {lead.stakeholderName ?? "their"}&apos;s profile. It opens in a new tab.</li>
        <li>
          {message.stepNumber === 0
            ? "Click Connect, then Add a note, and paste. If you are already connected, click Message and paste instead."
            : "Click Message and paste."}
        </li>
        <li>Read it once more, send it, and come back to this tab.</li>
      </ol>
      <div className="row" style={{ marginTop: 20 }}>
        <button className="btn btn-primary" onClick={copy} data-testid="copy-linkedin">
          {copied ? "Copied" : "1. Copy message"}
        </button>
        {lead.linkedinUrl ? (
          <a
            className="btn btn-line"
            href={lead.linkedinUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => setOpened(true)}
            data-testid="open-linkedin"
          >
            2. Open profile
          </a>
        ) : (
          <span className="body" style={{ fontSize: 14 }}>
            No profile was found. Search LinkedIn for {lead.stakeholderName ?? lead.company}.
          </span>
        )}
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          data-testid="copy-chrome-prompt"
          onClick={async () => {
            await navigator.clipboard.writeText(
              chromePrompt({ profileUrl: lead.linkedinUrl, name: lead.stakeholderName, company: lead.company, firstTouch: message.stepNumber === 0, message: message.body }),
            );
            setCopiedPrompt(true);
          }}
        >
          {copiedPrompt ? "Copied the instruction" : "Copy for Claude in Chrome"}
        </button>
        <a className="mono-sm" href="/help/linkedin#chrome" target="_blank">
          What is this, and the risks
        </a>
      </div>
      <form
        className={`sendbox ${opened || copied ? "attention" : ""}`}
        action={(fd) =>
          start(async () => {
            await markSentAction(fd);
            router.refresh();
          })
        }
      >
        <input type="hidden" name="messageId" value={message.id} />
        <p style={{ fontSize: 17, fontWeight: 500 }}>Did you send it?</p>
        <p className="body" style={{ fontSize: 14, marginTop: 4 }}>
          Marking it sent starts the clock for the follow up.
        </p>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn btn-primary btn-sm" disabled={pending} data-testid="mark-sent">
            Yes, I sent it
          </button>
          <span className="body" style={{ fontSize: 14 }}>
            Not yet? It stays here until you do.
          </span>
        </div>
      </form>
    </div>
  );
}

const GOOD = ["Right size", "Right industry", "Good reason to reach out now", "Right person"];
const BAD = ["Too small", "Too big", "Wrong industry", "Already a client or talking to us", "Wrong person", "Reason is weak or old"];

/** Lead feedback: what makes a good or bad fit steers the next research run. */
function FitFeedback({ lead }: { lead: CardLead }) {
  const router = useRouter();
  const [verdict, setVerdict] = useState<"good" | "bad" | null>(lead.fitFeedback);
  const [chips, setChips] = useState<string[]>([]);
  const [note, setNote] = useState(lead.fitNote ?? "");
  const [saved, setSaved] = useState<string | null>(lead.fitFeedback === "good" ? "Saved. More leads like this one." : null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const options = verdict === "bad" ? BAD : GOOD;
  const text = [...chips, note.trim()].filter(Boolean).join(". ");
  const save = () =>
    start(async () => {
      setError(null);
      const r = verdict === "good" ? await likeLeadAction({ leadId: lead.id, note: text }) : await rejectLeadAction({ leadId: lead.id, reason: text });
      if (r.error) return setError(r.error);
      setSaved(verdict === "good" ? "Saved. More leads like this one." : "Removed. The next run avoids leads like this.");
      router.refresh();
    });
  return (
    <div className="side-block" data-testid="fit-feedback">
      <p className="mono-sm muted">Lead feedback</p>
      <h3>Is this a good lead?</h3>
      <div className="verdict">
        <button
          type="button"
          className="good"
          aria-pressed={verdict === "good"}
          onClick={() => {
            setVerdict("good");
            setChips([]);
            setSaved(null);
          }}
          data-testid="fit-good"
        >
          Good fit
        </button>
        <button
          type="button"
          className="bad"
          aria-pressed={verdict === "bad"}
          onClick={() => {
            setVerdict("bad");
            setChips([]);
            setSaved(null);
          }}
          data-testid="fit-bad"
        >
          Not a fit
        </button>
      </div>
      {verdict && !saved && (
        <>
          <p className="body">{verdict === "good" ? "What makes it good? Optional." : "Why not? The next run learns from this."}</p>
          <div className="chips" style={{ marginTop: 12 }}>
            {options.map((c) => (
              <button
                key={c}
                type="button"
                className="chip"
                aria-pressed={chips.includes(c)}
                onClick={() => setChips((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]))}
              >
                {c}
              </button>
            ))}
          </div>
          <textarea
            className="field"
            style={{ marginTop: 12, minHeight: 72, fontSize: 15 }}
            placeholder="Add a note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="fit-note"
          />
          <button
            className={`btn ${verdict === "good" ? "btn-primary" : "btn-line"}`}
            style={{ marginTop: 12, width: "100%" }}
            disabled={pending || (verdict === "bad" && !text)}
            onClick={save}
            data-testid="fit-save"
          >
            {verdict === "good" ? "Save" : "Remove this lead"}
          </button>
        </>
      )}
      {saved && (
        <p className="body" style={{ marginTop: 12 }} data-testid="fit-saved">
          {saved}
        </p>
      )}
      {error && (
        <p className="flag" style={{ marginTop: 12 }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Warm paths: people the user knows at this company, from their own LinkedIn export and Gmail headers. */
function WarmPaths({
  lead,
  warm,
  hasConnections,
  gmailConnected,
  actingAs,
}: {
  lead: CardLead;
  warm: CardProps["warm"];
  hasConnections: boolean;
  gmailConnected: boolean;
  actingAs: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(lead.warmIntro ?? "");
  const [inbox, setInbox] = useState<{ name: string; email: string; lastDate: string; direction: string }[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="side-block" data-testid="warm-paths">
      <p className="mono-sm muted">Warm paths</p>
      <h3>Who do you know at {lead.company}?</h3>
      {warm.length > 0 ? (
        <ul className="people" data-testid="warm-connections">
          {warm.slice(0, 6).map((c) => (
            <li key={c.fullName}>
              <button type="button" className="linkbtn" style={{ textAlign: "left" }} onClick={() => setName(c.fullName)}>
                <strong>{c.fullName}</strong>
                <span className="meta">
                  {c.position ?? "Connection"}
                  {c.connectedOn ? `, connected ${c.connectedOn.slice(0, 4)}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="body">
          {hasConnections ? (
            "None of your LinkedIn connections work here."
          ) : (
            <>
              <a href="/warm">Add your LinkedIn connections</a> to see who you know at each company.
            </>
          )}
        </p>
      )}
      {gmailConnected && !actingAs && (
        <>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            style={{ marginTop: 14 }}
            disabled={pending}
            data-testid="check-gmail"
            onClick={() =>
              start(async () => {
                const r = await inboxContactsAction({ leadId: lead.id });
                if (r.error !== undefined) setStatus(r.error);
                else setInbox(r.people);
              })
            }
          >
            People you&apos;ve emailed there
          </button>
          {inbox && (
            <ul className="people" data-testid="inbox-contacts">
              {inbox.length === 0 && <li className="body">No emails with anyone at this company in the last 2 years.</li>}
              {inbox.map((c) => (
                <li key={c.email}>
                  <button type="button" className="linkbtn" style={{ textAlign: "left" }} onClick={() => setName(c.name)}>
                    <strong>{c.name}</strong>
                    <span className="meta">
                      {c.email}, {c.direction}, last {c.lastDate}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <form
        style={{ marginTop: 16 }}
        action={() =>
          start(async () => {
            const r = await warmIntroAction({ leadId: lead.id, name });
            if (r.error !== undefined) return setStatus(r.error);
            setStatus(name.trim() ? (r.redrafting ? `Rewriting the drafts to mention ${name.trim()}.` : `Saved. New drafts will mention ${name.trim()}.`) : "Removed.");
            router.refresh();
          })
        }
      >
        <label className="lbl mono-sm" htmlFor={`w-${lead.id}`}>
          Someone you both know
        </label>
        <div className="row" style={{ alignItems: "stretch", flexWrap: "nowrap" }}>
          <input
            id={`w-${lead.id}`}
            className="field"
            style={{ fontSize: 15, padding: "8px 12px" }}
            placeholder="Their name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="warm-name"
          />
          <button className="btn btn-line btn-sm" disabled={pending || name.trim() === (lead.warmIntro ?? "")} data-testid="warm-save">
            Use
          </button>
        </div>
        <p className="body" style={{ fontSize: 13 }}>
          The drafts mention them in one line. They never say this person referred you.
        </p>
      </form>
      {status && (
        <p className="body" style={{ marginTop: 8, color: "var(--blue)" }} role="status" data-testid="warm-status">
          {status}
        </p>
      )}
    </div>
  );
}
