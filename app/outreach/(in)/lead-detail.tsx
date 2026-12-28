"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reasonOf } from "@/lib/claims";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { wordCount } from "@/lib/text";
import type { FoundEmail } from "@/lib/services/lead-email";
import type { LeadRow } from "@/lib/services/user-view";
import type { AboutLine, ClientMatch, CompanyProfile } from "@/lib/types";
import type { Signal } from "@/lib/signals";
import { approveAction, draftLeadsAction, feedbackAction, markSentAction, skipAction } from "../../(app)/drafts/actions";
import { inboxContactsAction, likeLeadAction, rejectLeadAction, restoreDraftAction, setEmailAction, warmIntroAction } from "./actions";
import { tried } from "./tried";

export type CardLead = {
  id: string;
  company: string;
  website: string | null;
  stakeholderName: string | null;
  title: string | null;
  email: string | null;
  /** The page it is printed on, "apollo", "hunter", or "user" when it was typed in. */
  emailSource: string | null;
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
  /** What the company does. Null until it has been looked up. */
  companyProfile: CompanyProfile | null;
  /** Why it suits the user: the client it is like. Null until it has been compared. */
  match: Omit<ClientMatch, "key"> | null;
  /** The kind of news in the reason. */
  kind: Signal | null;
  /** The company is being looked up right now. */
  looking: boolean;
};

type Channel = "email" | "linkedin";

export type CardMessage = {
  id: string;
  channel: Channel;
  stepNumber: number;
  subject: string | null;
  body: string;
  status: "drafted" | "flagged" | "approved";
  flagged: string[];
};

export type SentMessage = Omit<CardMessage, "status" | "flagged"> & { on: string | null };

/** One lead, as the list and its open view need it. */
export type LeadProps = {
  isNew: boolean;
  added: string;
  state: LeadRow["state"];
  drafting: boolean;
  status: string | null;
  lists: LeadRow["lists"];
  skipped: LeadRow["skipped"];
  lead: CardLead;
  messages: CardMessage[];
  sent: SentMessage[];
  warm: { fullName: string; position: string | null; connectedOn: string | null }[];
};

export type Workspace = { hasConnections: boolean; gmailConnected: boolean; actingAs: boolean };

type DetailProps = LeadProps & Workspace;

const CHANNEL = { email: "Email", linkedin: "LinkedIn" } as const;
const step = (n: number) => (n === 0 ? "First message" : `Follow up ${n}`);

/** What opening a lead shows: the details and drafts on the left, the verdict and warm paths on the right. */
export function LeadDetail(p: DetailProps & { onTurnedDown: () => void }) {
  const { lead } = p;
  const { fact, guess } = reasonOf(lead);
  const first = lead.stakeholderName?.split(" ")[0] ?? "them";
  const emailInPlay = [...p.messages.filter((m) => m.status === "approved"), ...p.sent].some((m) => m.channel === "email");
  return (
    <div className="lead" data-testid="lead-detail">
      <div className="lead-main">
        <div className="facts">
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

          <dl className="reach">
            <div>
              <dt className="mono-sm muted">Email</dt>
              <dd>
                <LeadEmail lead={lead} fixed={emailInPlay} contacted={p.sent.length > 0} />
              </dd>
            </div>
            {(lead.website || lead.linkedinUrl) && (
              <div>
                <dt className="mono-sm muted">Links</dt>
                <dd className="reach-links">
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
                </dd>
              </div>
            )}
          </dl>
        </div>
        <Outreach {...p} />
        {p.sent.length > 0 && <SentList sent={p.sent} />}
      </div>

      <aside className="lead-side" aria-label={`Your verdict and warm paths for ${lead.company}`}>
        <FitFeedback
          lead={lead}
          inGmail={p.messages.some((m) => m.channel === "email" && m.status === "approved")}
          onTurnedDown={p.onTurnedDown}
        />
        <WarmPaths lead={lead} warm={p.warm} drafting={p.drafting} hasConnections={p.hasConnections} gmailConnected={p.gmailConnected} actingAs={p.actingAs} />
      </aside>
    </div>
  );
}

const sourceName = (s: string | null) => (s === "apollo" ? "From Apollo" : s === "hunter" ? "From Hunter" : s === "user" ? "Added by you" : null);

/** The lead's address with its source, or two ways to get one: look for a published address, or type it in. */
function LeadEmail({ lead, fixed, contacted }: { lead: CardLead; fixed: boolean; contacted: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState(false);
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<FoundEmail | null>(null);
  const [msg, setMsg] = useState<{ kind: "note" | "flag"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [searching, search] = useTransition();
  const save = (address: string, source?: string) =>
    start(async () => {
      const r = await tried(() => setEmailAction({ leadId: lead.id, email: address, source }));
      if (r.error !== undefined) return setMsg({ kind: "flag", text: r.error });
      setForm(false);
      setFound(null);
      // A lead already past its first message stays on the channel that message used.
      setMsg({ kind: "note", text: contacted && !r.drafting && !fixed ? "Saved. Follow ups for this lead stay on LinkedIn." : "Saved." });
      router.refresh();
    });
  const find = () =>
    search(async () => {
      setMsg(null);
      setFound(null);
      let r: { found?: FoundEmail | null; error?: string };
      try {
        const res = await fetch("/api/leads/find-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leadId: lead.id }),
        });
        if (res.status === 401) return router.push("/outreach/sign-in");
        r = await res.json();
      } catch {
        r = { error: "The search did not finish. Try again in a minute." };
      }
      if (r.error !== undefined) return setMsg({ kind: "flag", text: r.error });
      if (r.found) setFound(r.found);
      else setMsg({ kind: "note", text: "No published address found. You can add one if you have it." });
    });
  return (
    <div data-testid="lead-email">
      {lead.email ? (
        <p className="reach-links">
          <span data-testid="email-address">{lead.email}</span>
          {sourceName(lead.emailSource) ? (
            <span className="muted">{sourceName(lead.emailSource)}</span>
          ) : (
            lead.emailSource && (
              <a href={lead.emailSource} target="_blank" rel="noreferrer">
                Source
              </a>
            )
          )}
          {!fixed && !form && (
            <button type="button" className="linkbtn" onClick={() => setForm(true)} data-testid="change-email">
              Change
            </button>
          )}
        </p>
      ) : (
        !form &&
        !found && (
          <div className="row">
            <button type="button" className="btn btn-soft btn-sm" disabled={searching} onClick={find} data-testid="find-email">
              {searching ? "Searching" : "Find email"}
            </button>
            <button type="button" className="btn btn-quiet btn-sm" disabled={searching} onClick={() => setForm(true)} data-testid="add-email">
              Add it myself
            </button>
            {searching && <span className="muted">This takes up to a minute.</span>}
          </div>
        )
      )}
      {found && (
        <div className="found" data-testid="found-email">
          <p>
            <strong>{found.email}</strong>{" "}
            {sourceName(found.source) ? (
              <span className="muted">{sourceName(found.source)}</span>
            ) : (
              <a href={found.source} target="_blank" rel="noreferrer">
                See the page
              </a>
            )}
          </p>
          {found.shared && <p className="body">This may be a shared address. Check the page before you use it.</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => save(found.email, found.source)} data-testid="use-email">
              Use this email
            </button>
            <button type="button" className="btn btn-quiet btn-sm" disabled={pending} onClick={() => setFound(null)}>
              Don&apos;t use it
            </button>
          </div>
        </div>
      )}
      {form && (
        <form className="row" action={() => save(email)}>
          <input
            type="email"
            required
            className="field"
            style={{ flex: 1, minWidth: 200, fontSize: 15, padding: "8px 12px" }}
            placeholder="name@company.com"
            aria-label={`Email for ${lead.stakeholderName ?? lead.company}`}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-testid="email-input"
          />
          <button className="btn btn-line btn-sm" disabled={pending} data-testid="save-email">
            Save
          </button>
          <button type="button" className="btn btn-quiet btn-sm" disabled={pending} onClick={() => setForm(false)}>
            Cancel
          </button>
        </form>
      )}
      {msg && (
        <p className={msg.kind === "flag" ? "flag" : "body"} style={{ marginTop: 10 }} role="status" data-testid="email-status">
          {msg.text}
        </p>
      )}
    </div>
  );
}

function SentList({ sent }: { sent: SentMessage[] }) {
  return (
    <div className="sentlist" data-testid="sent-list">
      <p className="mono-sm muted">Already sent</p>
      {sent.map((m) => (
        <div key={m.id} className="sentitem">
          <p className="mono-sm">
            {CHANNEL[m.channel]}, {step(m.stepNumber).toLowerCase()}
            {m.on ? `, ${m.on}` : ""}
          </p>
          {m.subject && <p className="subject">{m.subject}</p>}
          <p className="body">{m.body}</p>
        </div>
      ))}
    </div>
  );
}

/** The messages waiting for this lead, one tab each. All of them stay mounted, so switching tabs keeps what was typed. */
function Outreach(p: DetailProps) {
  const [tab, setTab] = useState<{ id: string; channel: Channel } | null>(null);
  const [said, setSaid] = useState("");
  const picked = p.messages.find((m) => m.id === tab?.id) ?? p.messages.find((m) => m.channel === tab?.channel);
  // While the draft the user was on is being rewritten, its tab stays: another one does not take its place mid-read.
  const rewriting = !picked && p.drafting ? (tab?.channel ?? null) : null;
  const current = rewriting ? null : (picked ?? p.messages[0] ?? null);
  // Remembered, so a draft that arrives later adds a tab and does not move the user to it.
  if (current && current.id !== tab?.id) setTab({ id: current.id, channel: current.channel });

  if (!p.messages.length) {
    return (
      <div className="msgs">
        {p.state === "writing" && (
          <div className="tabpanel" data-testid="writing">
            <p className="mono-sm muted">Drafts</p>
            <p className="body" style={{ marginTop: 8 }}>
              Writing the drafts for {p.lead.company}. This takes about a minute; the page updates on its own.
            </p>
          </div>
        )}
        {(p.state === "not_drafted" || p.state === "failed") && (
          <div className="tabpanel">
            <WriteDrafts lead={p.lead} />
          </div>
        )}
        <Skipped lead={p.lead} channels={p.skipped} />
      </div>
    );
  }
  const label = (m: CardMessage) =>
    p.messages.some((x) => x.id !== m.id && x.channel === m.channel) ? `${CHANNEL[m.channel]}, ${step(m.stepNumber).toLowerCase()}` : CHANNEL[m.channel];
  return (
    <div className="msgs">
      <div className="tabs" role="tablist" aria-label={`Messages for ${p.lead.company}`}>
        {rewriting && (
          <button type="button" role="tab" className="tab" aria-selected data-testid={`tab-${rewriting}`}>
            <span className="dot" />
            {CHANNEL[rewriting]}
          </button>
        )}
        {p.messages.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            id={`tab-${m.id}`}
            aria-controls={`panel-${m.id}`}
            className="tab"
            aria-selected={m.id === current?.id}
            onClick={() => setTab({ id: m.id, channel: m.channel })}
            data-testid={`tab-${m.channel}`}
          >
            <span className={`dot ${m.status === "approved" ? "done" : "ready"}`} />
            {label(m)}
          </button>
        ))}
        {p.drafting && !rewriting && (
          <span className="tab-note mono-sm muted" role="status" data-testid="drafting">
            Writing another draft
          </span>
        )}
      </div>
      {rewriting && (
        <div className="tabpanel" role="tabpanel" data-testid="writing">
          <p className="body">Writing the new {rewriting === "email" ? "email" : "LinkedIn note"}. This takes about a minute; the page updates on its own.</p>
        </div>
      )}
      {!p.drafting && p.lead.draftError && (
        <div className="tabpanel" style={{ borderBottom: "1px solid var(--line)" }}>
          <WriteDrafts lead={p.lead} />
        </div>
      )}
      {p.messages.map((m) => (
        <div key={m.id} className="tabpanel" role="tabpanel" id={`panel-${m.id}`} aria-labelledby={`tab-${m.id}`} hidden={m.id !== current?.id}>
          {m.status !== "approved" ? (
            <DraftEditor lead={p.lead} message={m} gmailConnected={p.gmailConnected} actingAs={p.actingAs} onDone={setSaid} />
          ) : m.channel === "linkedin" ? (
            <LinkedInSend lead={p.lead} message={m} />
          ) : (
            <EmailSaved message={m} actingAs={p.actingAs} />
          )}
        </div>
      ))}
      <Skipped lead={p.lead} channels={p.skipped} />
      <p className="said" role="status">
        {said}
      </p>
    </div>
  );
}

/** Asks for the drafts a lead is missing, after a failure or when it has none. */
function WriteDrafts({ lead }: { lead: CardLead }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="row spread"
      action={(fd) =>
        start(async () => {
          const r = await tried(async () => {
            await draftLeadsAction(fd);
            return {};
          });
          setError("error" in r ? r.error : null);
          router.refresh();
        })
      }
    >
      <input type="hidden" name="leadId" value={lead.id} />
      <p className="body" style={{ flex: 1, minWidth: 240 }} role="status" data-testid="draft-problem">
        {error ?? (lead.draftError ? `The last draft did not work: ${lead.draftError}` : "No drafts for this lead yet.")}
      </p>
      <button className="btn btn-primary" disabled={pending} data-testid="write-drafts">
        {lead.draftError ? "Try again" : "Write drafts"}
      </button>
    </form>
  );
}

/** "Don't send on ..." can be undone until the lead has been written to. */
function Skipped({ lead, channels }: { lead: CardLead; channels: Channel[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return channels.map((channel) => (
    <p key={channel} className="undo" data-testid={`skipped-${channel}`}>
      {error ?? `You chose not to send on ${CHANNEL[channel]}.`}{" "}
      <button
        type="button"
        className="linkbtn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await tried(() => restoreDraftAction({ leadId: lead.id, channel }));
            setError(r.error ?? null);
            router.refresh();
          })
        }
      >
        Bring the draft back
      </button>
    </p>
  ));
}

const TONE = ["Shorter", "More casual", "More formal", "Warmer", "Less salesy", "Lead with the reason", "Simpler words"];

function DraftEditor({ lead, message, gmailConnected, actingAs, onDone }: { lead: CardLead; message: CardMessage; gmailConnected: boolean; actingAs: boolean; onDone: (text: string) => void }) {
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
      const r = await tried(fn);
      if (r.error) setMsg({ kind: "flag", text: r.error });
      else {
        setMsg({ kind: "ok", text: ok });
        onDone(ok);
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
          {actingAs ? "This person has not connected Gmail yet. Only they can." : "Connect Gmail (at the top of this page) to save emails to your drafts."}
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
              message.channel === "email" ? `Saved to ${actingAs ? "their" : "your"} Gmail drafts.` : "Approved. Copy it and send it from your LinkedIn.",
            )
          }
        >
          {message.channel === "email" ? `Approve, save to ${actingAs ? "their " : ""}Gmail drafts` : "Approve"}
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

function EmailSaved({ message, actingAs }: { message: CardMessage; actingAs: boolean }) {
  return (
    <div data-testid="email-saved">
      <p className="ok">
        {actingAs
          ? "The email is in this person's Gmail drafts. They send it from there, and it is marked sent here once Gmail shows it sent."
          : "The email is in your Gmail drafts. Send it from Gmail; it is marked sent here once Gmail shows it sent."}
      </p>
      {message.subject && <p className="subject" style={{ marginTop: 16 }}>{message.subject}</p>}
      <p className="body" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>
        {message.body}
      </p>
      {!actingAs && (
        <a className="btn btn-line" style={{ marginTop: 16 }} href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noreferrer">
          Open Gmail drafts
        </a>
      )}
    </div>
  );
}

/**
 * T6: the user sends LinkedIn messages themselves. One button copies the text and opens the profile in a new tab;
 * the app never requests or automates a LinkedIn page.
 */
function LinkedInSend({ lead, message }: { lead: CardLead; message: CardMessage }) {
  const router = useRouter();
  const [copy, setCopy] = useState<"copied" | "blocked" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const copyAndOpen = async () => {
    try {
      await navigator.clipboard.writeText(message.body);
      setCopy("copied");
    } catch {
      // Opening LinkedIn now would have the user paste whatever they copied last.
      return setCopy("blocked");
    }
    if (lead.linkedinUrl) window.open(lead.linkedinUrl, "_blank", "noopener,noreferrer");
  };
  return (
    <div data-testid="linkedin-send">
      <p className="body" style={{ whiteSpace: "pre-wrap", color: "var(--ink)" }} data-testid="linkedin-text">
        {message.body}
      </p>
      <div className="row" style={{ marginTop: 20 }}>
        <button type="button" className="btn btn-primary" onClick={copyAndOpen} data-testid="copy-open">
          {lead.linkedinUrl ? "Copy and open LinkedIn" : "Copy message"}
        </button>
        <form
          action={(fd) =>
            start(async () => {
              const r = await tried(async () => {
                await markSentAction(fd);
                return {};
              });
              setError("error" in r ? r.error : null);
              router.refresh();
            })
          }
        >
          <input type="hidden" name="messageId" value={message.id} />
          <button className="btn btn-line" disabled={pending} data-testid="mark-sent">
            I sent it
          </button>
        </form>
      </div>
      <p className="body" style={{ fontSize: 14, marginTop: 12 }} role="status">
        {copy === "blocked" ? (
          <>
            Your browser blocked copying. Select the message above and copy it
            {lead.linkedinUrl ? (
              <>
                , then open their{" "}
                <a href={lead.linkedinUrl} target="_blank" rel="noreferrer">
                  LinkedIn profile
                </a>
              </>
            ) : null}
            .
          </>
        ) : (
          <>
            {copy ? "Copied. " : ""}
            {message.stepNumber === 0 ? "On LinkedIn, click Connect, then Add a note, and paste." : "On LinkedIn, click Message and paste."}
          </>
        )}
      </p>
      {error && (
        <p className="flag" style={{ marginTop: 12 }} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const GOOD = ["Right size", "Right industry", "Good reason to reach out now", "Right person"];
const BAD = ["Too small", "Too big", "Wrong industry", "Already a client or talking to us", "Wrong person", "Reason is weak or old"];

/**
 * The verdict on the lead, which steers the next research run. "Good fit" saves on the click and a reason is optional.
 * "Not a fit" needs a reason. Either can be changed later.
 */
function FitFeedback({ lead, inGmail, onTurnedDown }: { lead: CardLead; inGmail: boolean; onTurnedDown: () => void }) {
  const router = useRouter();
  const saved = lead.fitFeedback;
  /** The verdict whose reason is being written. Nothing is saved until the user saves it. */
  const [form, setForm] = useState<"good" | "bad" | null>(null);
  const [chips, setChips] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const text = [...chips, note.trim()].filter(Boolean).join(". ");
  const ask = (v: "good" | "bad", was: string) => {
    setForm(v);
    setChips([]);
    setNote(was);
    setError(null);
  };
  const save = (v: "good" | "bad", reason: string) =>
    start(async () => {
      setError(null);
      const r = await tried(() => (v === "good" ? likeLeadAction({ leadId: lead.id, note: reason }) : rejectLeadAction({ leadId: lead.id, reason })));
      if (r.error) return setError(r.error);
      setForm(null);
      if (v === "bad") onTurnedDown();
      router.refresh();
    });
  const pick = (v: "good" | "bad") => {
    if (v === saved) setForm(null);
    else if (v === "good") save("good", "");
    else if (form !== "bad") ask("bad", "");
  };
  const look = (v: "good" | "bad") => ({ className: form === v && saved !== v ? `${v} picking` : v, "aria-pressed": saved === v && (form ?? v) === v });
  return (
    <div className="side-block" data-testid="fit-feedback">
      <h3>Is this a good lead?</h3>
      <div className="verdict">
        <button type="button" {...look("good")} disabled={pending} onClick={() => pick("good")} data-testid="fit-good">
          Good fit
        </button>
        <button type="button" {...look("bad")} disabled={pending} onClick={() => pick("bad")} data-testid="fit-bad">
          Not a fit
        </button>
      </div>
      <div role="status">
        {saved && !form && (
          <div data-testid="fit-saved">
            <p className="body">{saved === "good" ? "Saved. The next search looks for more like this." : "Saved. The next search avoids leads like this."}</p>
            {lead.fitNote && <p className="verdict-note">{lead.fitNote}</p>}
          </div>
        )}
      </div>
      {saved && !form && (
        <button
          type="button"
          className="linkbtn"
          style={{ marginTop: 10, color: "var(--blue)", fontSize: 14 }}
          onClick={() => ask(saved, lead.fitNote ?? "")}
          data-testid="fit-edit"
        >
          {lead.fitNote ? "Edit the reason" : "Say why"}
        </button>
      )}
      {form && (
        <>
          <p className="body">{form === "good" ? "What makes it good?" : "Pick a reason to save this. The next search learns from it."}</p>
          <div className="chips" style={{ marginTop: 12 }}>
            {(form === "bad" ? BAD : GOOD).map((c) => (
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
            placeholder={form === "bad" ? "Or write your own" : "Add a note"}
            aria-label="Your note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="fit-note"
          />
          {form === "bad" && inGmail && (
            <p className="body">The email you approved stays in your Gmail drafts. Delete it there if you no longer want to send it.</p>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 12, width: "100%" }}
            disabled={pending || !text}
            onClick={() => save(form, text)}
            data-testid="fit-save"
          >
            Save
          </button>
        </>
      )}
      {error && (
        <p className="flag" style={{ marginTop: 12 }} role="alert">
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
  drafting,
  hasConnections,
  gmailConnected,
  actingAs,
}: {
  lead: CardLead;
  warm: LeadProps["warm"];
  drafting: boolean;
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
              <a href="/outreach/warm">Add your LinkedIn connections</a> to see who you know at each company.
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
                const r = await tried(() => inboxContactsAction({ leadId: lead.id }));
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
            const r = await tried(() => warmIntroAction({ leadId: lead.id, name }));
            if (r.error !== undefined) return setStatus(r.error);
            setStatus(!name.trim() ? "Removed." : r.redrafting ? "Saved." : `Saved. New drafts will mention ${name.trim()}.`);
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
          {status === "Saved." && drafting ? ` Rewriting the drafts to mention ${lead.warmIntro ?? "them"}.` : ""}
        </p>
      )}
    </div>
  );
}
