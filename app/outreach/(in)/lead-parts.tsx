"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FoundEmail } from "@/lib/services/lead-email";
import type { LeadRow } from "@/lib/services/user-view";
import type { Signal } from "@/lib/signals";
import type { AboutLine, ClientMatch, CompanyProfile } from "@/lib/types";
import { setEmailAction } from "./actions";
import { OutIcon } from "./lead-icons";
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
  /** What the source reported, and what the app concluded from it. */
  fact: string | null;
  guess: string | null;
  /** The fact in a few words, for the closed line: "Opened 17 stores across five states". */
  headline: string | null;
  reasonUrl: string | null;
  /** When it was published: "11 Jun" for the list, "11 June 2026" for the open lead. */
  reasonOn: { short: string; long: string } | null;
  fitFeedback: "good" | "bad" | null;
  fitNote: string | null;
  warmIntro: string | null;
  /** Why the last draft did not work, in plain words. */
  draftProblem: string | null;
  /** What the company does. Null until it has been looked up. */
  companyProfile: CompanyProfile | null;
  /** Why it suits the user: the client it is like. Null until it has been compared. */
  match: Omit<ClientMatch, "key"> | null;
  /** The kind of news in the reason. */
  kind: Signal | null;
  /** The company is being looked up, or compared with the client list, right now. */
  looking: boolean;
  /** Back on this day, when the person is out of office. */
  awayUntil: string | null;
};

export type Channel = "email" | "linkedin";

export type CardMessage = {
  id: string;
  channel: Channel;
  stepNumber: number;
  subject: string | null;
  body: string;
  /** The address an email goes to. */
  to: string | null;
  status: "drafted" | "flagged" | "approved";
  /** Approved, and saved as a draft in Gmail. */
  inGmail: boolean;
  flagged: string[];
};

export type SentMessage = Pick<CardMessage, "id" | "channel" | "stepNumber" | "subject" | "body"> & { on: string | null };

/** One lead, as the list and its open view need it. */
export type LeadProps = {
  isNew: boolean;
  added: string;
  state: LeadRow["state"];
  drafting: boolean;
  status: string | null;
  act: boolean;
  fresh: boolean;
  lists: LeadRow["lists"];
  skipped: LeadRow["skipped"];
  askReply: boolean;
  /** Where to read the reply is only known when it came by email. */
  reply: { on: string | null; answered: boolean; url: string | null } | null;
  lead: CardLead;
  messages: CardMessage[];
  sent: SentMessage[];
  warm: { fullName: string; position: string | null; connectedOn: string | null }[];
};

export type Workspace = { hasConnections: boolean; hasClients: boolean; gmailConnected: boolean; actingAs: boolean; /** A client on their private link, who sees no setup. */ visiting: boolean };

/** The next lead that waits for the user, offered once this one is done. */
export type NextLead = { company: string; status: string | null; open: () => void } | null;

export type DetailProps = LeadProps & Workspace & { next: NextLead; onTurnedDown: () => void };

export const CHANNEL = { email: "Email", linkedin: "LinkedIn" } as const;
export const step = (n: number) => (n === 0 ? "first message" : `follow up ${n}`);

/** A first email can still be added next to a LinkedIn note, so the ask for an address sits with the drafts. */
export const askInTab = (p: LeadProps) => !p.lead.email && p.messages.length > 0 && p.messages.every((m) => m.stepNumber === 0) && p.sent.length === 0;

export function siteName(url: string) {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "Website";
}

export function Out({ href, children, testId }: { href: string; children: React.ReactNode; testId?: string }) {
  return (
    <a className="out" href={href} target="_blank" rel="noreferrer" data-testid={testId}>
      {children}
      <OutIcon />
    </a>
  );
}

const sourceName = (s: string | null) => (s === "apollo" ? "From Apollo" : s === "hunter" ? "From Hunter" : s === "user" ? "Added by you" : null);

/** The lead's address with its source, or two ways to get one: look for a published address, or type it in. */
export function LeadEmail({ lead, fixed, contacted }: { lead: CardLead; fixed: boolean; contacted: boolean }) {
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
      setMsg({ kind: "note", text: r.noneLeft ? "Saved. Today's drafts are used up, so have the email written tomorrow." : contacted && !r.drafting && !fixed ? "Saved. Follow ups for this lead stay on LinkedIn." : "Saved." });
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
        // The page itself knows where to go: the password page of a private link, or the sign in page.
        if (res.status === 401) return router.push("/outreach");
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
        <>
          <span className="address" data-testid="email-address">
            {lead.email}
          </span>
          <p className="links">
            {sourceName(lead.emailSource) ? (
              <span className="muted">{sourceName(lead.emailSource)}</span>
            ) : (
              lead.emailSource && <Out href={lead.emailSource}>Source</Out>
            )}
            {!fixed && !form && (
              <button type="button" className="linkbtn link" onClick={() => setForm(true)} data-testid="change-email">
                Change
              </button>
            )}
          </p>
        </>
      ) : (
        !form &&
        !found && (
          <div className="row">
            <button type="button" className="btn btn-line btn-sm" disabled={searching} onClick={find} data-testid="find-email">
              {searching ? "Searching" : "Find email"}
            </button>
            <button type="button" className="btn btn-quiet btn-sm" disabled={searching} onClick={() => setForm(true)} data-testid="add-email">
              Add it myself
            </button>
            {searching && <span className="small muted">This takes up to a minute.</span>}
          </div>
        )
      )}
      {found && (
        <div className="found" data-testid="found-email">
          <p>
            <span className="address">{found.email}</span>{" "}
            {sourceName(found.source) ? <span className="muted">{sourceName(found.source)}</span> : <Out href={found.source}>See the page</Out>}
          </p>
          {found.shared && <p className="small muted">This may be a shared address. Check the page before you use it.</p>}
          <div className="row">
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
        <form className="email-form" action={() => save(email)}>
          <input
            type="email"
            required
            className="field"
            placeholder="name@company.com"
            aria-label={`Email for ${lead.stakeholderName ?? lead.company}`}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-testid="email-input"
          />
          <button className="btn btn-line" disabled={pending} data-testid="save-email">
            Save
          </button>
          <button type="button" className="btn btn-bare" disabled={pending} onClick={() => setForm(false)}>
            Cancel
          </button>
        </form>
      )}
      {msg && (
        <p className={msg.kind === "flag" ? "flag" : "small muted"} style={{ marginTop: 8 }} role="status" data-testid="email-status">
          {msg.text}
        </p>
      )}
    </div>
  );
}
