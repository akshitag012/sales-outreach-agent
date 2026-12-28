"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { firstName, wordCount } from "@/lib/text";
import { approveAction, draftLeadsAction, feedbackAction, markSentAction, skipAction } from "../../(app)/drafts/actions";
import { answeredAction, approveWithoutGmailAction, repliedAction, restoreDraftAction } from "./actions";
import { DownIcon, MailIcon, NoteIcon, YesIcon } from "./lead-icons";
import { askInTab, CHANNEL, LeadEmail, Out, step, type CardLead, type CardMessage, type Channel, type DetailProps, type NextLead } from "./lead-parts";
import { tried } from "./tried";

const COPIED = "Approved. Subject and message are copied.";
const NOTE = { email: "email", linkedin: "LinkedIn note" } as const;

/** What comes after the message on screen: the lead's other message, or the next lead that waits. */
type Next = { label: string; button: string; go: () => void } | null;

/** The messages waiting for this lead, one tab each. All of them stay mounted, so switching tabs keeps what was typed. */
export function Outreach(p: DetailProps) {
  const { lead } = p;
  const address = askInTab(p);
  const [tab, setTab] = useState<{ id: string; channel: Channel } | null>(null);
  /** What the user just did here. It is read out. */
  const [said, setSaid] = useState("");
  const [box, acted] = useKeyboardAfter([p.state, ...p.messages.map((m) => m.id + m.status)].join());
  const onDone = (text: string) => {
    acted();
    setSaid(text);
  };
  const asking = address && tab?.id === "address";
  const picked = asking ? undefined : (p.messages.find((m) => m.id === tab?.id) ?? p.messages.find((m) => m.channel === tab?.channel));
  // While the draft the user was on is being rewritten, its tab stays: another one does not take its place mid-read.
  const rewriting = !asking && !picked && p.drafting ? (tab?.channel ?? null) : null;
  const current = rewriting || asking ? null : (picked ?? p.messages.find((m) => m.status !== "approved") ?? p.messages[0] ?? null);
  // Remembered, so a draft that arrives later adds a tab and does not move the user to it.
  if (current && current.id !== tab?.id) setTab({ id: current.id, channel: current.channel });

  if (p.lists.includes("bad")) {
    return (
      <div className="msgs">
        <div className="sheet still">
          <Plain title="Nothing will be sent" text="You turned this lead down. Mark it as a good fit to bring it back." />
        </div>
      </div>
    );
  }
  if (p.reply) return <Replied {...p} reply={p.reply} />;
  if (!p.messages.length) {
    const nothing = p.state === "idle" && !said;
    return (
      <div className="msgs" ref={box} hidden={nothing && !p.skipped.length && !p.askReply}>
        {!nothing && (
          <div className="sheet">
            {p.state === "writing" && (
              <div data-testid="writing">
                <Plain busy title="Writing the drafts" text="This takes about a minute. The page updates on its own." />
              </div>
            )}
            {p.state === "next" && <Plain busy title="The drafts come next" text="They show up here on their own. You can already say if this lead fits." />}
            {(p.state === "not_drafted" || p.state === "failed") && <WriteDrafts lead={lead} />}
            {p.state === "idle" && (
              <>
                <Plain title={said} text="Nothing else waits for you here." />
                <Bar next={nextLead(p.next)} />
              </>
            )}
          </div>
        )}
        {p.askReply && <AskReply lead={lead} />}
        <Skipped lead={lead} channels={p.skipped} />
      </div>
    );
  }

  const label = (m: CardMessage) =>
    m.stepNumber > 0 || p.messages.some((x) => x.id !== m.id && x.channel === m.channel) ? `${CHANNEL[m.channel]}, ${step(m.stepNumber)}` : CHANNEL[m.channel];
  const after = (m: CardMessage): Next => {
    const other = p.messages.find((x) => x.id !== m.id && x.status !== "approved") ?? p.messages.find((x) => x.id !== m.id && !x.inGmail && x.status === "approved");
    if (!other) return nextLead(p.next);
    const name = NOTE[other.channel];
    const open = () => {
      setTab({ id: other.id, channel: other.channel });
      document.getElementById(`tab-${other.id}`)?.focus({ preventScroll: true });
    };
    return other.status === "approved" ? { label: `send the ${name}`, button: `Go to the ${name}`, go: open } : { label: `approve the ${name}`, button: `Review the ${name}`, go: open };
  };
  return (
    <div className="msgs" ref={box}>
      {p.askReply && <AskReply lead={lead} />}
      <div className="tabs" role="tablist" aria-label={`Messages for ${lead.company}`}>
        {rewriting && (
          <button type="button" role="tab" className="tab" aria-selected data-testid={`tab-${rewriting}`}>
            {rewriting === "email" ? <MailIcon /> : <NoteIcon />}
            {CHANNEL[rewriting]} <small>writing</small>
          </button>
        )}
        {address && !(rewriting === "email") && (
          <button type="button" role="tab" className="tab" aria-selected={asking} onClick={() => setTab({ id: "address", channel: "email" })} data-testid="tab-address">
            <MailIcon />
            Email <small>needs an address</small>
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
            {m.channel === "email" ? <MailIcon /> : <NoteIcon />}
            {label(m)} <small>{m.inGmail ? "in Gmail" : m.status === "approved" ? "ready to send" : "to review"}</small>
          </button>
        ))}
        {p.drafting && !rewriting && (
          <span className="tab-note busy" role="status" data-testid="drafting">
            Writing another draft
          </span>
        )}
      </div>
      <div className="sheet">
        {rewriting && (
          <div role="tabpanel" data-testid="writing">
            <Plain busy title={`Writing the ${NOTE[rewriting]}`} text="This takes about a minute. The page updates on its own." />
          </div>
        )}
        {asking && (
          <div className="plain" role="tabpanel">
            <h4>No email address yet</h4>
            <p>The email is written once there is an address for {firstName(lead.stakeholderName) || "this person"}.</p>
            <LeadEmail lead={lead} fixed={false} contacted={false} />
          </div>
        )}
        {!p.drafting && lead.draftProblem && <WriteDrafts lead={lead} />}
        {p.messages.map((m) => (
          <div key={m.id} role="tabpanel" id={`panel-${m.id}`} aria-labelledby={`tab-${m.id}`} hidden={m.id !== current?.id}>
            {m.status !== "approved" ? (
              <DraftEditor {...p} message={m} onDone={onDone} />
            ) : m.channel === "linkedin" ? (
              <LinkedInSend lead={lead} message={m} onDone={onDone} />
            ) : m.inGmail ? (
              <EmailSaved lead={lead} message={m} actingAs={p.actingAs} gmailConnected={p.gmailConnected} next={after(m)} onDone={onDone} />
            ) : (
              <EmailSend lead={lead} message={m} onDone={onDone} justCopied={said === COPIED} />
            )}
          </div>
        ))}
      </div>
      <Skipped lead={lead} channels={p.skipped} />
      <p className="said" role="status">
        {said}
      </p>
    </div>
  );
}

const nextLead = (next: NextLead): Next => next && { label: next.status ? `${next.company}, ${lower(next.status)}` : next.company, button: `Open ${short(next.company)}`, go: next.open };
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** Some companies come with their legal name and the group they belong to. */
const short = (company: string) => (company.length > 28 ? "the next lead" : company);

function Plain({ title, text, busy, children }: { title: string; text: string; busy?: boolean; children?: React.ReactNode }) {
  return (
    <div className="plain">
      <h4 className={busy ? "busy" : undefined}>{title}</h4>
      <p>{text}</p>
      {children}
    </div>
  );
}

/**
 * A step often takes the button that was clicked off the page. Once `state` shows the step is done, the keyboard goes to
 * what follows: the next step, else the tab now on screen. Never to an approve button, which a second Enter would press.
 */
function useKeyboardAfter(state: string) {
  const box = useRef<HTMLDivElement>(null);
  const waiting = useRef(false);
  useEffect(() => {
    if (!waiting.current) return;
    waiting.current = false;
    const visible = [...(box.current?.querySelectorAll<HTMLElement>('[data-testid="next-step"] button, [role="tab"][aria-selected="true"]') ?? [])].filter((el) => el.offsetParent);
    (visible.find((el) => el.role !== "tab") ?? visible[0])?.focus({ preventScroll: true });
  }, [state]);
  return [box, () => (waiting.current = true)] as const;
}

/** The strip at the foot of a message. It stays at the bottom of the window while the message is in view. */
function Bar({ next, children }: { next?: Next; children?: React.ReactNode }) {
  return (
    <div className="bar">
      {children}
      {next && (
        <div className="bar-row" data-testid="next-step">
          <p className="bar-next">
            <strong>Next:</strong> {next.label}
          </p>
          <button type="button" className="btn btn-primary" onClick={next.go}>
            {next.button}
          </button>
        </div>
      )}
    </div>
  );
}

/** Asks for the drafts a lead is missing, after a failure or when it has none. */
function WriteDrafts({ lead }: { lead: CardLead }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const problem = error ?? lead.draftProblem;
  return (
    <form
      className="plain"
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
      <h4>{problem ? "The last draft did not work" : "No drafts for this lead yet"}</h4>
      <p role="status" data-testid="draft-problem">
        {problem ?? "Say if it is a good fit, or have the drafts written now."}
      </p>
      <button className="btn btn-primary" disabled={pending} data-testid="write-drafts">
        {problem ? "Try again" : "Write drafts"}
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
      {error ?? `You chose not to send on ${channel === "email" ? "email" : "LinkedIn"}.`}{" "}
      <button
        type="button"
        className="linkbtn link"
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

/** The person answered. The user writes back themselves, where they wrote before. */
function Replied({ lead, reply, next, actingAs }: DetailProps & { reply: NonNullable<DetailProps["reply"]> }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [box, acted] = useKeyboardAfter(String(reply.answered));
  const [pending, start] = useTransition();
  const first = firstName(lead.stakeholderName) || lead.company;
  return (
    <div className="msgs" ref={box} data-testid="replied">
      <div className="sheet">
        <Plain
          title={reply.on ? `${first} replied on ${reply.on}` : `${first} replied`}
          text={reply.answered ? "You said you answered. Nothing more is sent from here." : reply.url ? "Read the reply and answer it in Gmail. No more follow ups go out." : `Answer ${first} where you wrote to them. No more follow ups go out.`}
        />
        {(!reply.answered || done) && (
          <Bar next={reply.answered ? nextLead(next) : null}>
            {!reply.answered && (
              <div className="bar-row">
                <p className="bar-next">
                  <strong>Next:</strong> answer {first}
                </p>
                {reply.url && !actingAs && (
                  <a className="btn btn-primary" href={reply.url} target="_blank" rel="noreferrer">
                    Open the reply in Gmail
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-line"
                  disabled={pending}
                  data-testid="answered"
                  onClick={() =>
                    start(async () => {
                      const r = await tried(() => answeredAction({ leadId: lead.id }));
                      if (r.error !== undefined) return setError(r.error);
                      acted();
                      setDone(true);
                      router.refresh();
                    })
                  }
                >
                  I answered
                </button>
              </div>
            )}
            {error && <Problem text={error} />}
          </Bar>
        )}
      </div>
    </div>
  );
}

/** A reply on LinkedIn, or to an email the user sent themselves, never reaches the app. Without this, follow ups would go on. */
function AskReply({ lead }: { lead: CardLead }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="ask-reply">
      <p>Did {firstName(lead.stakeholderName) || lead.company} reply? The app cannot see replies to messages you sent yourself.</p>
      <button
        type="button"
        className="btn btn-line"
        disabled={pending}
        data-testid="they-replied"
        onClick={() =>
          start(async () => {
            const r = await tried(() => repliedAction({ leadId: lead.id }));
            setError(r.error ?? null);
            router.refresh();
          })
        }
      >
        They replied
      </button>
      {error && <Problem text={error} />}
    </div>
  );
}

const Problem = ({ text }: { text: string }) => (
  <p className="flag" role="alert" data-testid="editor-status">
    {text}
  </p>
);

const TONE = ["Shorter", "More casual", "More formal", "Warmer", "Less salesy", "Lead with the reason", "Simpler words"];

/** Who an email goes to, and its subject. Looks the same before and after it is approved. */
function MailHead({ lead, message, count, children }: { lead: CardLead; message: CardMessage; count?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="mail-row">
        <span>To</span>
        <p className="mail-to">
          <strong>{lead.stakeholderName ?? lead.company}</strong>
          <span className="address">{message.to}</span>
        </p>
        {count}
      </div>
      <div className="mail-row">{children}</div>
    </>
  );
}

/** A LinkedIn note, drawn as the message the person will see. */
function NoteFrame({ lead, count, children }: { lead: CardLead; count?: React.ReactNode; children: React.ReactNode }) {
  const name = lead.stakeholderName ?? lead.company;
  return (
    <div className="thread">
      <span className="face" aria-hidden="true">
        {name
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => x.charAt(0).toUpperCase())
          .join("")}
      </span>
      <p className="thread-name">
        <strong>{name}</strong>
        <span>{[lead.title, lead.company].filter(Boolean).join(", ")}</span>
      </p>
      {count}
      <div className="bubble">{children}</div>
    </div>
  );
}

/** Grows with what is typed: the hidden copy next to the field sets its height. */
function Growing({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div className="grow" data-text={`${text} `}>
      {children}
    </div>
  );
}

function DraftEditor({ lead, message, gmailConnected, actingAs, onDone }: DetailProps & { message: CardMessage; onDone: (text: string) => void }) {
  const router = useRouter();
  const [subject, setSubject] = useState(message.subject ?? "");
  const [body, setBody] = useState(message.body);
  const [changing, setChanging] = useState(false);
  const [tone, setTone] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const email = message.channel === "email";
  const edited = body !== message.body || subject !== (message.subject ?? "");
  const over = email ? wordCount(body) > EMAIL_MAX_WORDS : body.length > LINKEDIN_MAX_CHARS;
  const copies = email && !gmailConnected;
  const first = firstName(lead.stakeholderName) || lead.company;

  const run = (fn: () => Promise<{ error?: string }>, ok: string | Promise<string>) =>
    start(async () => {
      setError(null);
      const r = await tried(fn);
      if (r.error) {
        setError(r.error);
        // Gmail may have been disconnected since the page opened. What was typed stays.
        router.refresh();
        return;
      }
      onDone(await ok);
      router.refresh();
    });
  const approve = () => {
    if (!email) return run(() => approveAction({ messageId: message.id, subject: null, body }), "Approved. Copy it and send it from your LinkedIn.");
    if (!copies) return run(() => approveAction({ messageId: message.id, subject, body }), `Saved to ${actingAs ? "their" : "your"} Gmail drafts.`);
    // Browsers allow copying only during the click itself, so it comes before the save.
    const copied = copyText(asText(subject, body)).then((ok) => (ok ? COPIED : "Approved."));
    run(() => approveWithoutGmailAction({ messageId: message.id, subject, body }), copied);
  };
  const count = (
    <span className={over ? "count over" : "count"} data-testid="draft-count">
      {email ? `${wordCount(body)} of ${EMAIL_MAX_WORDS} words` : `${body.length} of ${LINKEDIN_MAX_CHARS} characters`}
    </span>
  );
  const text = (
    <Growing text={body}>
      <textarea
        aria-label={email ? `Email to ${lead.stakeholderName ?? lead.company}` : `LinkedIn note to ${lead.stakeholderName ?? lead.company}`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        data-testid="draft-body"
      />
    </Growing>
  );

  return (
    <div data-testid="draft-editor" data-channel={message.channel}>
      {message.flagged.length > 0 && (
        <p className="flag" data-testid="flagged">
          <strong>Check this draft before you approve it.</strong> {message.flagged.join(" ")}
        </p>
      )}
      {email ? (
        <>
          <MailHead lead={lead} message={message} count={count}>
            <label htmlFor={`s-${message.id}`}>Subject</label>
            <Growing text={subject}>
              <textarea
                id={`s-${message.id}`}
                rows={1}
                className="subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value.replace(/\n/g, " "))}
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                data-testid="draft-subject"
              />
            </Growing>
          </MailHead>
          <div className="letter">{text}</div>
        </>
      ) : (
        <NoteFrame lead={lead} count={count}>
          {text}
        </NoteFrame>
      )}
      <Bar>
        {changing && (
          <div className="change" id={`c-${message.id}`}>
            <h4>What should change?</h4>
            <div className="chips">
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
            <div className="join">
              <input
                className="field"
                aria-label="Anything else to change"
                placeholder="Anything else, for example: mention their new Pune office"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                data-testid="tone-note"
              />
              <button
                type="button"
                className="btn btn-line"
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
        )}
        {error && <Problem text={error} />}
        <div className="bar-row">
          <p className={lead.awayUntil ? "bar-next" : "bar-next wide-only"}>
            {lead.awayUntil ? (
              <>
                {first} is away until {lead.awayUntil}
              </>
            ) : (
              <>
                <strong>Next:</strong> approve this {message.stepNumber > 0 ? "follow up" : NOTE[message.channel]}
              </>
            )}
          </p>
          <button type="button" className="btn btn-primary" disabled={pending || over || !!lead.awayUntil} data-testid="approve" onClick={approve}>
            {!email ? "Approve" : copies ? "Approve and copy" : actingAs ? "Approve, save to their Gmail drafts" : "Approve, save to Gmail drafts"}
          </button>
          <button type="button" className="btn btn-quiet" aria-expanded={changing} aria-controls={changing ? `c-${message.id}` : undefined} onClick={() => setChanging(!changing)} data-testid="change-wording">
            Change the wording <DownIcon />
          </button>
          <button
            type="button"
            className="btn btn-bare push"
            disabled={pending}
            data-testid="skip-channel"
            onClick={() => run(() => skipAction({ messageId: message.id }), `No ${email ? "email" : "LinkedIn message"} for this lead.`)}
          >
            Don&apos;t send on {email ? "email" : "LinkedIn"}
          </button>
        </div>
        {over && (
          <p className="bar-hint over">
            {email ? `Emails stay under ${EMAIL_MAX_WORDS} words.` : `LinkedIn allows ${LINKEDIN_MAX_CHARS} characters in a note.`} Cut it down to approve it.
          </p>
        )}
        {edited && !over && (
          <p className="bar-hint" data-testid="teaches-voice">
            Your edits teach your voice. Later drafts follow them.
          </p>
        )}
      </Bar>
    </div>
  );
}

const asText = (subject: string | null, body: string) => (subject ? `${subject}\n\n${body}` : body);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** An approved email, as it was approved. */
function Approved({ lead, message }: { lead: CardLead; message: CardMessage }) {
  return (
    <>
      <MailHead lead={lead} message={message}>
        <span>Subject</span>
        <p className="subject">{message.subject}</p>
      </MailHead>
      <p className="letter approved" data-testid="approved-text">
        {message.body}
      </p>
    </>
  );
}

function EmailSaved({ lead, message, actingAs, gmailConnected, next, onDone }: { lead: CardLead; message: CardMessage; actingAs: boolean; gmailConnected: boolean; next: Next; onDone: (text: string) => void }) {
  const sent = useSent(message, onDone);
  return (
    <div data-testid="email-saved">
      <Approved lead={lead} message={message} />
      <Bar next={next}>
        <div className="bar-row">
          <p className="bar-done">
            <YesIcon />
            {actingAs ? "In their Gmail drafts." : "In your Gmail drafts."}
          </p>
          <p className="bar-text">
            {actingAs ? "They send it from there." : "Send it from Gmail."}{" "}
            {gmailConnected ? "It is marked sent here once Gmail shows it sent." : "The app can no longer see that Gmail, so click I sent it afterwards."}
          </p>
          {!gmailConnected && sent.button}
          {!actingAs && (
            <span className="push">
              <Out href="https://mail.google.com/mail/u/0/#drafts">Open Gmail drafts</Out>
            </span>
          )}
        </div>
        {sent.error && <Problem text={sent.error} />}
      </Bar>
    </div>
  );
}

/** Marks a message the user sent themselves as sent. */
function useSent(message: CardMessage, onDone: (text: string) => void) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const button = (
    <form
      action={(fd) =>
        start(async () => {
          const r = await tried(async () => {
            await markSentAction(fd);
            return {};
          });
          setError("error" in r ? r.error : null);
          if (!("error" in r)) onDone("Marked as sent.");
          router.refresh();
        })
      }
    >
      <input type="hidden" name="messageId" value={message.id} />
      <button className="btn btn-line" disabled={pending} data-testid="mark-sent">
        I sent it
      </button>
    </form>
  );
  return { button, error };
}

/** An email approved without Gmail: the user sends it from their own email app. The app has no way to send it. */
function EmailSend({ lead, message, onDone, justCopied }: { lead: CardLead; message: CardMessage; onDone: (text: string) => void; justCopied: boolean }) {
  const [copied, setCopied] = useState<"copied" | "blocked" | null>(justCopied ? "copied" : null);
  const sent = useSent(message, onDone);
  const link = `mailto:${encodeURIComponent(message.to ?? "").replace("%40", "@")}?subject=${encodeURIComponent(message.subject ?? "")}&body=${encodeURIComponent(message.body.replace(/\r?\n/g, "\r\n"))}`;
  return (
    <div data-testid="email-send">
      <Approved lead={lead} message={message} />
      <Bar>
        <div className="bar-row">
          <p className="bar-next wide-only">
            <strong>Next:</strong> send it yourself
          </p>
          <a className="btn btn-primary" href={link} data-testid="open-mail">
            Open in my email app
          </a>
          <button type="button" className="btn btn-quiet" onClick={async () => setCopied((await copyText(asText(message.subject, message.body))) ? "copied" : "blocked")} data-testid="copy-email">
            {copied === "copied" ? "Copy again" : "Copy"}
          </button>
          {sent.button}
        </div>
        <p className="bar-hint" role="status">
          {copied === "blocked"
            ? "Your browser blocked copying. Select the text above and copy it."
            : `${copied ? "Subject and message are copied. " : ""}Send it to ${message.to ?? "them"}, then come back and click I sent it.`}
        </p>
        {sent.error && <Problem text={sent.error} />}
      </Bar>
    </div>
  );
}

/**
 * T6: the user sends LinkedIn messages themselves. One button copies the text and opens the profile in a new tab;
 * the app never requests or automates a LinkedIn page.
 */
function LinkedInSend({ lead, message, onDone }: { lead: CardLead; message: CardMessage; onDone: (text: string) => void }) {
  const [copy, setCopy] = useState<"copied" | "blocked" | null>(null);
  const sent = useSent(message, onDone);
  const copyAndOpen = async () => {
    // Opening LinkedIn after a failed copy would have the user paste whatever they copied last.
    if (!(await copyText(message.body))) return setCopy("blocked");
    setCopy("copied");
    if (lead.linkedinUrl) window.open(lead.linkedinUrl, "_blank", "noopener,noreferrer");
  };
  return (
    <div data-testid="linkedin-send">
      <NoteFrame lead={lead}>
        <p className="letter approved" data-testid="linkedin-text">
          {message.body}
        </p>
      </NoteFrame>
      <Bar>
        <div className="bar-row">
          <p className="bar-next wide-only">
            <strong>Next:</strong> send it yourself
          </p>
          <button type="button" className="btn btn-primary" onClick={copyAndOpen} data-testid="copy-open">
            {lead.linkedinUrl ? "Copy and open LinkedIn" : "Copy message"}
          </button>
          {sent.button}
        </div>
        <p className="bar-hint" role="status">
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
        {sent.error && <Problem text={sent.error} />}
      </Bar>
    </div>
  );
}
