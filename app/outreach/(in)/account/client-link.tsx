"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { MIN_PASSWORD } from "@/lib/limits";
import { tried } from "../tried";
import { removeLinkAction, saveLinkAction } from "./link-actions";

type Shown = { url: string; slug: string; version: number };

/** The private address of a client's leads: made here, copied to send, given a new password, or turned off. */
export function ClientLink({ workspace, client, link, opened, locked, suggested }: { workspace: string; client: string; link: Shown | null; opened: string | null; locked: boolean; suggested: string }) {
  const [password, setPassword] = useState(suggested);
  /** The password saved on this visit. The app keeps no copy that can be read, so this is the one time to copy it. */
  const [saved, setSaved] = useState<{ password: string; slug: string; version: number } | null>(null);
  const [changing, setChanging] = useState(false);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What was just done here. It is read out. */
  const [said, setSaid] = useState("");
  const [pending, start] = useTransition();

  // Each step takes the button that was pressed off the page, so the keyboard goes to what follows once that is there.
  const box = useRef<HTMLDivElement>(null);
  const next = useRef<"password" | "copy" | "new" | "off" | "off-now" | null>(null);
  useEffect(() => {
    const el = next.current && box.current?.querySelector<HTMLElement>(`[data-at="${next.current}"]`);
    if (!el) return;
    next.current = null;
    // Not when they have gone on to another field in the meantime.
    if (!document.activeElement || document.activeElement === document.body || box.current!.contains(document.activeElement)) el.focus();
  });
  const go = (to: typeof next.current) => {
    next.current = to;
    setError(null);
  };

  // The link may have been changed in another window since. Its password is then not the one saved here.
  const known = link && saved && saved.slug === link.slug && saved.version === link.version ? saved.password : null;

  const save = () =>
    start(async () => {
      setError(null);
      const typed = password.trim();
      const r = await tried(() => saveLinkAction({ workspace, password: typed }));
      if (r.error !== undefined) return setError(r.error);
      go("copy");
      setSaved({ password: typed, slug: r.slug, version: r.version });
      setChanging(false);
      setClosing(false);
      setCopied(false);
      setSaid("Saved. Copy the address and the password now. The password is not shown again.");
    });
  const remove = () =>
    start(async () => {
      setError(null);
      const r = await tried(() => removeLinkAction({ workspace }));
      if (r.error) return setError(r.error);
      go("password");
      setSaved(null);
      setChanging(false);
      setClosing(false);
      setCopied(false);
      setPassword(suggested);
      setSaid("The link is off.");
    });
  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(known ? `Your leads: ${link!.url}\nPassword: ${known}` : link!.url);
      setCopied(true);
      setSaid("Copied.");
    } catch {
      setError("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };

  const field = (
    <form className="ac-form" action={save} data-testid="link-password">
      <label className="qs-field">
        <span>{link ? "New password" : "Password for the client"}</span>
        <input data-at="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={MIN_PASSWORD} maxLength={200} autoComplete="off" spellCheck={false} autoCapitalize="none" />
      </label>
      <div className="ac-end">
        <button className="qs-btn qs-go" disabled={pending}>
          {pending ? "Saving" : link ? "Save the new password" : "Create the link"}
        </button>
        {link && (
          <button
            type="button"
            className="qs-link"
            onClick={() => {
              go("new");
              setChanging(false);
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );

  return (
    <div className="ac-form" data-testid="client-link" ref={box}>
      {!link ? (
        field
      ) : (
        <>
          <dl className="ac-share">
            <dt>Address</dt>
            <dd data-testid="link-address">{link.url}</dd>
            <dt>Password</dt>
            <dd data-testid="link-saved">{known ?? <span className="muted">Not shown again. Set a new one if it is lost.</span>}</dd>
          </dl>
          {known && <p>Copy both now. The password is not shown again.</p>}
          <p data-testid="link-opened">
            {locked
              ? "Locked for 15 minutes after 10 wrong passwords. A new password opens it now. If it keeps happening, turn the link off and make a new one, which has a new address."
              : opened
                ? `${client} last opened it on ${opened}.`
                : `${client} has not opened it yet.`}
          </p>
          {changing ? (
            field
          ) : (
            <div className="ac-end">
              <button type="button" className="qs-btn qs-go" data-at="copy" onClick={copy}>
                {copied ? "Copied" : known ? "Copy address and password" : "Copy address"}
              </button>
              <button
                type="button"
                className="qs-btn qs-outline"
                data-at="new"
                onClick={() => {
                  go("password");
                  setPassword(suggested);
                  setClosing(false);
                  setChanging(true);
                }}
              >
                New password
              </button>
              {!closing && (
                <button
                  type="button"
                  className="qs-link"
                  data-at="off"
                  onClick={() => {
                    go("off-now");
                    setClosing(true);
                  }}
                >
                  Turn off
                </button>
              )}
            </div>
          )}
          {closing && (
            <div className="ac-end" data-testid="link-off">
              <p>{client} can then no longer open the leads. A new link has a new address.</p>
              <button type="button" className="qs-btn qs-outline" data-at="off-now" disabled={pending} onClick={remove}>
                Turn off the link
              </button>
              <button
                type="button"
                className="qs-link"
                onClick={() => {
                  go("off");
                  setClosing(false);
                }}
              >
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
      <p className="said" role="status">
        {said}
      </p>
    </div>
  );
}
