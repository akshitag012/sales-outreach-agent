"use client";

import type { MouseEvent, ReactNode } from "react";
import type { SetupView } from "@/lib/services/quick-setup";
import { Icon } from "./icons";

const CONNECT = "/api/google/connect?for=start";
/** The kinds of email the scan looks for, as they would look in an inbox. */
const LOOKS_FOR = ["Invoice for March", "Proposal, as discussed", "Signed contract attached"];

/** Way 3: the user's own Gmail and Calendar, only when they connect them. */
export function EmailScan({
  gmail,
  email,
  actingAs,
  company,
  failed,
  on,
  onChange,
  beforeLeaving,
}: {
  gmail: SetupView["gmail"];
  email: string | null;
  actingAs: boolean;
  company: string;
  failed: boolean;
  on: boolean;
  onChange: (on: boolean) => void;
  /** Saves what was typed before the browser leaves for Google. */
  beforeLeaving: () => Promise<void>;
}) {
  const connected = gmail === "connected";

  async function leave(e: MouseEvent<HTMLAnchorElement>) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const to = e.currentTarget.href;
    await beforeLeaving();
    window.location.assign(to);
  }

  return (
    <section className="qs-way" data-source="email" aria-labelledby="way-email">
      <header className="qs-way-head">
        <span className="qs-tile">
          <Icon name="mail" />
        </span>
        <div>
          <h3 id="way-email">
            Email <span className="qs-optional">Optional</span>
          </h3>
          <p>Finds clients in past invoices and proposals.</p>
        </div>
      </header>
      <div className="qs-way-in">
        <div className="qs-inbox" aria-hidden="true" data-off={actingAs || (connected && !on) || undefined}>
          {LOOKS_FOR.map((subject) => (
            <span key={subject}>
              <i />
              <b>{subject}</b>
            </span>
          ))}
        </div>
        {actingAs ? (
          <p className="qs-aside" data-testid="email-not-yours">
            Only {company.trim() || "the client"} can connect their own email, from their own sign in. The list works without it.
          </p>
        ) : (
          <>
            <Reads />
            {connected ? (
              <button type="button" role="switch" aria-checked={on} className="qs-switch" onClick={() => onChange(!on)} data-testid="use-email">
                <span className="qs-switch-text">
                  <strong>{on ? "Your email is included" : "Include your email"}</strong>
                  <span>{email ?? "Gmail is connected"}</span>
                </span>
                <span className="qs-switch-track">
                  <i />
                </span>
              </button>
            ) : (
              <>
                {(failed || gmail === "ended") && (
                  <Problem>{failed ? "Google did not finish connecting. Try again." : "Google has ended the app's access to this Gmail. Connect it again to include it."}</Problem>
                )}
                {/* A full page load: this address redirects to Google. */}
                <a className="qs-btn qs-outline" href={CONNECT} onClick={(e) => void leave(e)} data-testid="connect-gmail">
                  {gmail === "ended" ? "Connect Gmail again" : "Connect Gmail"}
                </a>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const Reads = () => (
  <p className="qs-reads">
    For emails about invoices, proposals and contracts in the last 12 months, the app reads who they are from and to, the subject and the preview. For
    calendar events, it reads the title and the guests. No email is sent.
  </p>
);

const Problem = ({ children }: { children: ReactNode }) => (
  <p className="qs-bad" role="alert" data-testid="gmail-problem">
    {children}
  </p>
);
