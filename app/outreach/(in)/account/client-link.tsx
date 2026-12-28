"use client";

import { useState, useTransition } from "react";
import { MIN_PASSWORD } from "@/lib/limits";
import { tried } from "../tried";
import { removeLinkAction, saveLinkAction } from "./link-actions";

/** The private address of a client's leads: made here, copied to send, given a new password, or turned off. */
export function ClientLink({ workspace, client, url, opened, locked, suggested }: { workspace: string; client: string; url: string | null; opened: string | null; locked: boolean; suggested: string }) {
  const [password, setPassword] = useState(suggested);
  /** The password saved on this visit. The app keeps no copy that can be read, so this is the one time to copy it. */
  const [saved, setSaved] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState<"both" | "address" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      setError(null);
      const r = await tried(() => saveLinkAction({ workspace, password }));
      if (r.error) return setError(r.error);
      setSaved(password.trim());
      setChanging(false);
      setCopied(null);
    });
  const remove = () =>
    start(async () => {
      setError(null);
      const r = await tried(() => removeLinkAction({ workspace }));
      if (r.error) return setError(r.error);
      setSaved(null);
      setClosing(false);
      setCopied(null);
      setPassword(suggested);
    });
  const copy = async (what: "both" | "address") => {
    try {
      await navigator.clipboard.writeText(what === "both" ? `Your leads: ${url}\nPassword: ${saved}` : url!);
      setCopied(what);
    } catch {
      setError("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };

  const field = (
    <form className="ac-form" action={save} data-testid="link-password">
      <label className="qs-field">
        <span>{url ? "New password" : "Password for the client"}</span>
        <input value={password} onChange={(e) => setPassword(e.target.value)} required minLength={MIN_PASSWORD} maxLength={200} autoComplete="off" spellCheck={false} autoCapitalize="none" />
      </label>
      <div className="ac-end">
        <button className="qs-btn qs-go" disabled={pending}>
          {pending ? "Saving" : url ? "Save the new password" : "Create the link"}
        </button>
        {url && (
          <button type="button" className="qs-link" onClick={() => setChanging(false)}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );

  return (
    <div className="ac-form" data-testid="client-link">
      {!url ? (
        field
      ) : (
        <>
          <dl className="ac-share">
            <dt>Address</dt>
            <dd data-testid="link-address">{url}</dd>
            <dt>Password</dt>
            <dd data-testid="link-saved">{saved ?? <span className="muted">Not shown again. Set a new one if it is lost.</span>}</dd>
          </dl>
          {saved && <p>Copy both now. The password is not shown again.</p>}
          <p data-testid="link-opened">{locked ? "Locked for a few minutes after 10 wrong passwords. A new password opens it again." : opened ? `${client} last opened it on ${opened}.` : `${client} has not opened it yet.`}</p>
          {changing ? (
            field
          ) : (
            <div className="ac-end">
              <button type="button" className="qs-btn qs-go" onClick={() => copy(saved ? "both" : "address")}>
                {copied ? "Copied" : saved ? "Copy address and password" : "Copy address"}
              </button>
              <button
                type="button"
                className="qs-btn qs-outline"
                onClick={() => {
                  setPassword(suggested);
                  setChanging(true);
                }}
              >
                New password
              </button>
              {!closing && (
                <button type="button" className="qs-link" onClick={() => setClosing(true)}>
                  Turn off
                </button>
              )}
            </div>
          )}
          {closing && (
            <div className="ac-end" data-testid="link-off">
              <p>{client} can then no longer open the leads. A new link has a new address.</p>
              <button type="button" className="qs-btn qs-outline" disabled={pending} onClick={remove}>
                Turn off the link
              </button>
              <button type="button" className="qs-link" onClick={() => setClosing(false)}>
                Keep it
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="qs-stopped" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
