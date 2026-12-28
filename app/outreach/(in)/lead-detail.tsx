"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { firstName } from "@/lib/text";
import type { AboutLine } from "@/lib/types";
import { inboxContactsAction, likeLeadAction, rejectLeadAction, warmIntroAction } from "./actions";
import { Outreach } from "./lead-drafts";
import { DownIcon, KIND_NAMES, NoIcon, PageIcon, YesIcon } from "./lead-icons";
import { askInTab, CHANNEL, LeadEmail, Out, siteName, step, type CardLead, type DetailProps, type LeadProps, type SentMessage, type Workspace } from "./lead-parts";
import { tried } from "./tried";

/** What opening a lead shows: why it was picked and its drafts on the left, the verdict and everything else on the right. */
export function LeadDetail(p: DetailProps) {
  const { lead } = p;
  const first = firstName(lead.stakeholderName) || "them";
  const emailInPlay = [...p.messages.filter((m) => m.status === "approved"), ...p.sent].some((m) => m.channel === "email");
  const known = lead.about ?? [];
  const inTab = askInTab(p);
  return (
    <div className="lead" data-testid="lead-detail">
      <div className="lead-main">
        <Brief {...p} />
        <Outreach {...p} />
        {p.sent.length > 0 && <SentList sent={p.sent} reply={p.reply} name={lead.stakeholderName ?? lead.company} />}
      </div>
      <aside className="lead-side" aria-label={`Your verdict and more on ${lead.company}`}>
        <FitFeedback lead={lead} inGmail={p.messages.some((m) => m.inGmail)} onTurnedDown={p.onTurnedDown} />
        <div className="drawers">
          {known.length > 0 && (
            <Drawer title={`About ${first}`} peek={`${known.length} ${known.length === 1 ? "thing" : "things"} we found`} testId="about-person">
              <About lines={known} />
            </Drawer>
          )}
          <Drawer title="Contact details" peek={[lead.email ? "Email" : "No email yet", lead.linkedinUrl && "LinkedIn"].filter(Boolean).join(", ")} testId="contact">
            <dl className="details">
              <div>
                <dt>Email</dt>
                <dd>
                  {inTab ? (
                    <span className="muted">None yet. Find or add one under Email, next to the LinkedIn note.</span>
                  ) : (
                    <LeadEmail lead={lead} fixed={emailInPlay} contacted={p.sent.length > 0} />
                  )}
                </dd>
              </div>
              {lead.linkedinUrl && (
                <div>
                  <dt>LinkedIn</dt>
                  <dd>
                    <Out href={lead.linkedinUrl} testId="linkedin-profile">
                      {lead.stakeholderName ? `${first}'s profile` : "Profile"}
                    </Out>
                  </dd>
                </div>
              )}
              {lead.website && (
                <div>
                  <dt>Website</dt>
                  <dd>
                    <Out href={lead.website}>{siteName(lead.website)}</Out>
                  </dd>
                </div>
              )}
            </dl>
          </Drawer>
          <Drawer title="Who you know there" peek={lead.warmIntro ? "In the drafts" : p.warm.length === 0 ? "No one yet" : p.warm.length === 1 ? "1 person" : `${p.warm.length} people`} testId="warm">
            <WarmPaths lead={lead} first={first} warm={p.warm} drafting={p.drafting} hasConnections={p.hasConnections} gmailConnected={p.gmailConnected} actingAs={p.actingAs} visiting={p.visiting} />
          </Drawer>
        </div>
      </aside>
    </div>
  );
}

const STRENGTH = { close: null, partial: "Only partly alike.", none: null } as const;

/** Why the company suits the user, why now, and what it does. */
function Brief({ lead, hasClients }: DetailProps) {
  const { match, fact, guess, companyProfile: about } = lead;
  const comparing = !match && lead.looking && hasClients;
  const whyNow = !!(fact || guess);
  const whatTitle = lead.company.length > 40 ? "What the company does" : `What ${lead.company} does`;
  return (
    <div className="brief" data-two={!!about || (lead.looking && !about)}>
      <section className="brief-why">
        <h3>{match || comparing || whyNow ? "Why it was picked" : "Nothing recent was found"}</h3>
        {match && (
          <p className="because" data-relation={match.relation ?? "none"} data-testid="match-why">
            {STRENGTH[match.strength] && <strong>{STRENGTH[match.strength]} </strong>}
            <Naming text={match.why} name={match.client} />
          </p>
        )}
        {comparing && <p className="busy">Comparing it with your clients</p>}
        {whyNow && (
          <div className="because news-now">
            <h4>Why now{fact && lead.kind ? `: ${KIND_NAMES[lead.kind].toLowerCase()}` : ""}</h4>
            {fact && <p data-testid="reason-fact">{fact}</p>}
            {(lead.reasonUrl || lead.reasonOn) && (
              <p className="src">
                {lead.reasonUrl && (
                  <Out href={lead.reasonUrl} testId="reason-source">
                    {siteName(lead.reasonUrl)}
                  </Out>
                )}
                {lead.reasonOn && <span>{lead.reasonOn.long}</span>}
              </p>
            )}
            {guess && (
              <p className="guess" data-testid="reason-guess">
                <strong>Guess</strong> {guess}
              </p>
            )}
          </div>
        )}
      </section>
      {about ? (
        <section className="brief-what" data-testid="company-about">
          <h3>{whatTitle}</h3>
          <p>{about.summary}</p>
          <p className="src">
            {[about.industry, about.size, about.place].filter(Boolean).length > 0 && <span>{[about.industry, about.size, about.place].filter(Boolean).join(", ")}</span>}
            <Out href={lead.website ?? about.url}>{siteName(lead.website ?? about.url)}</Out>
          </p>
        </section>
      ) : (
        lead.looking && (
          <section className="brief-what">
            <h3>{whatTitle}</h3>
            <p className="busy">Looking up what they do</p>
          </section>
        )
      )}
    </div>
  );
}

/** The client's name stands out the first time it is used. */
function Naming({ text, name }: { text: string; name: string | null }) {
  const at = name ? text.indexOf(name) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <strong>{name}</strong>
      {text.slice(at + name!.length)}
    </>
  );
}

function Drawer({ title, peek, testId, children }: { title: string; peek: string; testId: string; children: React.ReactNode }) {
  return (
    <details className="drawer" data-testid={`drawer-${testId}`}>
      <summary>
        <h3>{title}</h3>
        <span className="peek">{peek}</span>
        <DownIcon />
      </summary>
      <div className="drawer-in">{children}</div>
    </details>
  );
}

function About({ lines }: { lines: AboutLine[] }) {
  return (
    <ul className="known">
      {lines.map((a, i) =>
        a.guess ? (
          <li key={i} className="guess">
            <strong>Guess</strong> {a.text}
          </li>
        ) : (
          <li key={i}>
            <PageIcon />
            <span>
              {a.text} {a.url && <Out href={a.url}>{siteName(a.url)}</Out>}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}

/** What went out, oldest first, and the reply. */
function SentList({ sent, reply, name }: { sent: SentMessage[]; reply: LeadProps["reply"]; name: string }) {
  return (
    <section className="sentlist" data-testid="sent-list">
      <h3>Already sent</h3>
      <ol>
        {sent.map((m) => (
          <li key={m.id}>
            <span className="sent-on">{m.on}</span>
            <span className="pin" />
            <div className="sentitem">
              <p className="muted">
                {CHANNEL[m.channel]}, {step(m.stepNumber)}
              </p>
              {m.subject && <p className="subject">{m.subject}</p>}
              <p className="sent-body">{m.body}</p>
            </div>
          </li>
        ))}
        {reply && (
          <li className="replied">
            <span className="sent-on">{reply.on}</span>
            <span className="pin" />
            <p className="sentitem subject">{name} replied</p>
          </li>
        )}
      </ol>
    </section>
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
    const known = v === "bad" ? BAD : GOOD;
    const parts = was.split(". ").map((x) => x.trim());
    setForm(v);
    setChips(parts.filter((x) => known.includes(x)));
    setNote(parts.filter((x) => !known.includes(x)).join(". "));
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
    <section className="verdict-block" data-testid="fit-feedback">
      <h3>Is this a good lead?</h3>
      <div className="verdict">
        <button type="button" {...look("good")} disabled={pending} onClick={() => pick("good")} data-testid="fit-good">
          <YesIcon />
          Good fit
        </button>
        <button type="button" {...look("bad")} disabled={pending} onClick={() => pick("bad")} data-testid="fit-bad">
          <NoIcon />
          Not a fit
        </button>
      </div>
      <div role="status">
        {saved && !form && (
          <p className="verdict-note" data-testid="fit-saved">
            {lead.fitNote && <strong>{/[.!?]$/.test(lead.fitNote) ? lead.fitNote : `${lead.fitNote}.`} </strong>}
            {saved === "good" ? "The next search looks for more like this." : "The next search avoids leads like this."}{" "}
            <button type="button" className="linkbtn link" onClick={() => ask(saved, lead.fitNote ?? "")} data-testid="fit-edit">
              {lead.fitNote ? "Edit the reason" : "Say why"}
            </button>
          </p>
        )}
      </div>
      {form && (
        <>
          <p className="verdict-note">{form === "good" ? "What makes it good?" : "Pick a reason to save this. The next search learns from it."}</p>
          <div className="chips">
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
            placeholder={form === "bad" ? "Or write your own" : "Add a note"}
            aria-label="Your note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="fit-note"
          />
          {form === "bad" && inGmail && (
            <p className="verdict-note">The email you approved stays in your Gmail drafts. Delete it there if you no longer want to send it.</p>
          )}
          <div className="row">
            <button type="button" className="btn btn-primary btn-sm" disabled={pending || !text} onClick={() => save(form, text)} data-testid="fit-save">
              Save
            </button>
            <button type="button" className="btn btn-bare btn-sm" disabled={pending} onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="flag" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Warm paths: people the user knows at this company, from their own LinkedIn export and Gmail headers. */
function WarmPaths({
  lead,
  first,
  warm,
  drafting,
  hasConnections,
  gmailConnected,
  actingAs,
  visiting,
}: {
  lead: CardLead;
  first: string;
  warm: LeadProps["warm"];
  drafting: boolean;
} & Pick<Workspace, "hasConnections" | "gmailConnected" | "actingAs" | "visiting">) {
  const router = useRouter();
  const [name, setName] = useState(lead.warmIntro ?? "");
  const [inbox, setInbox] = useState<{ name: string; email: string; lastDate: string; direction: string }[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div data-testid="warm-paths">
      {warm.length > 0 ? (
        <>
          <ul className="paths" data-testid="warm-connections">
            {warm.slice(0, 6).map((c) => (
              <li key={c.fullName}>
                <span className="node">You</span>
                <i />
                <button type="button" className="node" onClick={() => setName(c.fullName)} title={`Mention ${c.fullName} in the drafts`}>
                  {c.fullName}
                  <span>
                    {c.position ?? "Connection"}
                    {c.connectedOn ? `, connected ${c.connectedOn.slice(0, 4)}` : ""}
                  </span>
                </button>
                <i className="unsure" />
                <span className="node unsure">{first}</span>
              </li>
            ))}
          </ul>
          <p className="small muted">
            They work at {lead.company}. We do not know if they know {first}, so ask before you mention them.
          </p>
        </>
      ) : (
        <p className="small muted">
          {hasConnections ? (
            "None of your LinkedIn connections work here."
          ) : visiting ? (
            "Do you know someone who knows them? Add the name below."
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
            className="btn btn-line btn-sm"
            style={{ marginTop: 10 }}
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
              {inbox.length === 0 && <li className="muted">No emails with anyone at this company in the last 2 years.</li>}
              {inbox.map((c) => (
                <li key={c.email}>
                  <button type="button" className="linkbtn" onClick={() => setName(c.name)}>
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
        action={() =>
          start(async () => {
            const r = await tried(() => warmIntroAction({ leadId: lead.id, name }));
            if (r.error !== undefined) return setStatus(r.error);
            setStatus(!name.trim() ? "Removed." : r.noneLeft ? `Saved. Today's rewrites are used up. Drafts written from tomorrow mention ${name.trim()}.` : r.redrafting ? "Saved." : `Saved. New drafts will mention ${name.trim()}.`);
            router.refresh();
          })
        }
      >
        <label className="lbl" style={{ marginTop: 14 }} htmlFor={`w-${lead.id}`}>
          Someone you both know
        </label>
        <div className="join">
          <input id={`w-${lead.id}`} className="field" placeholder="Their name" value={name} onChange={(e) => setName(e.target.value)} data-testid="warm-name" />
          <button className="btn btn-line" disabled={pending || name.trim() === (lead.warmIntro ?? "")} data-testid="warm-save">
            Use
          </button>
        </div>
        <p className="small muted" style={{ marginTop: 6 }}>
          The drafts mention them in one line. They never say this person referred you.
        </p>
      </form>
      {status && (
        <p className="small" style={{ marginTop: 6 }} role="status" data-testid="warm-status">
          {status}
          {status === "Saved." && drafting ? ` Rewriting the drafts to mention ${lead.warmIntro ?? "them"}.` : ""}
        </p>
      )}
    </div>
  );
}
