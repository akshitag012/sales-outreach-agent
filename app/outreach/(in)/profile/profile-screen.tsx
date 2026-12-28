"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { OUTREACH_HOME, OUTREACH_START } from "@/lib/roles";
import type { SetupView } from "@/lib/services/quick-setup";
import { CLIENT_RELATIONS } from "@/lib/types";
import { findLeadsAction, saveProfileAction } from "../start/actions";
import { Icon, RelationIcon } from "../start/icons";
import { settle } from "../start/settle";
import { Steps } from "../start/steps";
import { usePoll } from "../start/use-poll";
import { ClientList, GROUPS } from "./client-list";
import { editsFrom, missing, stamp, toSave, type Edits } from "./edits";
import { Who } from "./who";

const UNREACHED = "The app could not be reached. Your changes are still here. Try again in a moment.";

/** Edits that are not saved yet, kept for this tab so leaving the page or reloading it does not lose them. */
const keptKey = (workspace: string) => `outreach-profile:${workspace}`;

export function ProfileScreen({
  workspace,
  view,
  search,
  target,
  limit,
}: {
  workspace: string;
  view: SetupView;
  search: { found: number; target: number } | null;
  target: number;
  /** Why no search can start now, or null. */
  limit: string | null;
}) {
  const saved = editsFrom(view);
  const base = stamp(saved);
  const [edits, setEdits] = useState<Edits>(saved);
  const [listChanged, setListChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [finding, find] = useTransition();
  const [saving, startSave] = useTransition();
  usePoll(!!search);

  const firstBase = useRef(base);
  useEffect(() => {
    // After the first paint, so the page matches what the server sent.
    const t = requestAnimationFrame(() => {
      try {
        const kept = JSON.parse(sessionStorage.getItem(keptKey(workspace)) ?? "null") as { base: string; edits: Edits } | null;
        // Made on another version of the profile, for example before a new build: no longer of use.
        if (kept?.base === firstBase.current) setEdits(kept.edits);
        else sessionStorage.removeItem(keptKey(workspace));
      } catch {
        // Storage can be switched off. The page then only loses this safety net.
      }
    });
    return () => cancelAnimationFrame(t);
  }, [workspace]);

  function change(next: Edits) {
    setEdits(next);
    setError(null);
    setJustSaved(false);
    try {
      sessionStorage.setItem(keptKey(workspace), JSON.stringify({ base, edits: next }));
    } catch {}
  }
  const forget = () => {
    try {
      sessionStorage.removeItem(keptKey(workspace));
    } catch {}
  };

  const dirty = stamp(edits) !== base;
  const isSaved = !!view.profile?.saved;
  const busy = finding || saving;

  function ready() {
    const gap = missing(edits);
    setError(gap);
    return !gap;
  }
  const findLeads = () =>
    ready() &&
    find(async () => {
      const r = await settle(findLeadsAction({ ...toSave(edits), workspace }), UNREACHED);
      setError(r.error);
    });
  const saveChanges = () =>
    ready() &&
    startSave(async () => {
      const r = await settle(saveProfileAction({ ...toSave(edits), workspace }), UNREACHED);
      if (r.error !== undefined) return setError(r.error);
      forget();
      setListChanged(false);
      setJustSaved(true);
    });

  const counts = CLIENT_RELATIONS.map((relation) => ({ relation, n: view.clients.filter((c) => c.relation === relation).length })).filter((c) => c.n > 0);
  const notUsed = view.progress.filter((s) => s.state === "failed");
  return (
    <main className="qs-page" data-testid="profile">
      <div className="qs-head">
        <h1>Who we look for</h1>
        <Steps at={2} hasList hasLeads={view.leads > 0 || !!search} />
        <p>
          {view.company ? `For ${view.company}. ` : ""}Check the client list and who to look for, and change anything that is not right.
        </p>
      </div>

      {counts.length > 0 && (
        <nav className="qs-mix" aria-label="The client list by group">
          {counts.map((c) => (
            <a key={c.relation} href={`#list-${c.relation}`} data-relation={c.relation} style={{ flexGrow: c.n }}>
              <RelationIcon relation={c.relation} size={16} />
              <span className="qs-mix-t">{GROUPS[c.relation].title}</span>
              <span className="qs-num">{c.n}</span>
            </a>
          ))}
        </nav>
      )}
      {notUsed.length > 0 && view.status === "ready" && (
        <p className="qs-already" data-testid="not-used">
          <span>{notUsed.map((s) => (s.detail?.startsWith(s.label) ? s.detail : `${s.label}: ${s.detail ?? "This did not work. Try again."}`)).join(" ")}</span>
          <Link href={OUTREACH_START}>Add it another way</Link>
        </p>
      )}

      <div className="qs-halves">
        <ClientList workspace={workspace} clients={view.clients} documents={view.documents} onChanged={() => setListChanged(true)} />
        <Who edits={edits} onChange={change} company={view.company} />
      </div>

      <div className="qs-bar">
        {error && (
          <p className="qs-stopped" role="alert" data-testid="profile-error">
            <Icon name="no" size={14} />
            {error}
          </p>
        )}
        {search ? (
          <>
            <p className="qs-bar-text" role="status" data-testid="searching">
              <i className="qs-live" />
              <strong>A search is running.</strong>{" "}
              <span>
                {search.found} of {search.target} leads are in.
              </span>
            </p>
            <Save dirty={!isSaved || dirty || listChanged} saving={saving} done={justSaved} disabled={busy} onClick={saveChanges} />
            <Link className="qs-btn qs-go" href={OUTREACH_HOME}>
              See the leads
            </Link>
          </>
        ) : (
          <>
            <p className="qs-bar-text" data-testid="what-happens">
              {limit ? (
                <span data-testid="limit">{limit}</span>
              ) : (
                <>
                  <strong>{target} leads</strong>
                  <span>, the first one in about a minute, each with a draft. Nothing is sent.</span>
                </>
              )}
            </p>
            {(isSaved || limit) && <Save dirty={!isSaved || dirty || listChanged} saving={saving} done={justSaved} disabled={busy} onClick={saveChanges} />}
            <button type="button" className="qs-btn qs-go" onClick={findLeads} disabled={busy || !!limit} data-testid="find-leads">
              {finding ? "Starting the search" : "Find leads"}
            </button>
          </>
        )}
      </div>
    </main>
  );
}

function Save({ dirty, saving, done, disabled, onClick }: { dirty: boolean; saving: boolean; done: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <>
      <span className="qs-saved" role="status">
        {done && !dirty && (
          <>
            <Icon name="yes" size={12} />
            Saved
          </>
        )}
      </span>
      <button type="button" className="qs-btn qs-outline" onClick={onClick} disabled={disabled || !dirty} data-testid="save-changes" title="The leads you have are compared with the new list">
        {saving ? "Saving" : "Save changes"}
      </button>
    </>
  );
}
