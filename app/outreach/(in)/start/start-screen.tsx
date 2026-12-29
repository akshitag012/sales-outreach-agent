"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { OUTREACH_PROFILE, OUTREACH_START } from "@/lib/roles";
import type { SetupView } from "@/lib/services/quick-setup";
import { buildAction, saveInputsAction } from "./actions";
import { Building } from "./building";
import { Documents } from "./documents";
import { EmailScan } from "./email-scan";
import { Icon } from "./icons";
import { Notes } from "./notes";
import { settle, settleOrLeave } from "./settle";
import { Steps } from "./steps";
import { usePoll } from "./use-poll";
import { useUploads } from "./use-uploads";

type Inputs = { company: string; website: string; notes: string; useEmail: boolean };
type Field = keyof Inputs;
export type SaveState = { field: Field; state: "saving" | "saved" } | { field: Field; state: "failed"; text: string };

const SAVE_AFTER_MS = 700;
const BAD_SITE = "That website address does not look right. Write it like northwind.com.";

const bare = (url: string | null) => (url ?? "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
const siteOk = (site: string) => !site.trim() || /^(https?:\/\/)?[^/\s]+\.[^/\s]+/i.test(site.trim());

/** "2 files, your notes and the website" */
function listed(parts: string[]) {
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export function StartScreen({
  workspace,
  view,
  builtAt,
  email,
  actingAs,
  connect,
}: {
  workspace: string;
  view: SetupView;
  builtAt: string | null;
  email: string | null;
  actingAs: boolean;
  /** What happened when the user came back from connecting Gmail. */
  connect: "done" | "failed" | null;
}) {
  const router = useRouter();
  // Someone who connects Gmail from this page wants it searched, so the switch starts on. They can turn it off.
  const [inputs, setInputs] = useState<Inputs>({
    company: view.company ?? "",
    website: bare(view.website),
    notes: view.notes ?? "",
    useEmail: view.gmail === "connected" && !actingAs && (view.useEmail || connect === "done"),
  });
  const [save, setSave] = useState<SaveState | null>(null);
  const [siteBad, setSiteBad] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, ask] = useTransition();
  const uploads = useUploads(view.documents, workspace);

  const latest = useRef(inputs);
  const goodSite = useRef(inputs.website);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const site = useRef<HTMLInputElement>(null);

  // A half typed address is never sent, so it cannot hold back the notes typed next to it.
  const payload = (v: Inputs) => ({ ...v, website: siteOk(v.website) ? v.website : goodSite.current, workspace });

  const running = useRef<Promise<void>>(Promise.resolve());
  function saveNow(field: Field) {
    running.current = send(field);
    return running.current;
  }
  async function send(field: Field) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const sent = latest.current;
    if (siteOk(sent.website)) goodSite.current = sent.website;
    setSave({ field, state: "saving" });
    const r = await settleOrLeave(saveInputsAction(payload(sent)), "Not saved. Check your connection and keep this page open.");
    // More was typed in the meantime: that save reports for both.
    if (!r || latest.current !== sent) return;
    setSave(r.error !== undefined ? { field, state: "failed", text: r.error } : { field, state: "saved" });
  }
  function change<K extends Field>(field: K, value: Inputs[K]) {
    latest.current = { ...latest.current, [field]: value };
    setInputs(latest.current);
    setError(null);
    if (field === "website" && siteOk(latest.current.website)) setSiteBad(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveNow(field), SAVE_AFTER_MS);
  }
  /** Leaving a field, or the page, saves at once. Waits for a save that is already on its way. */
  const flush = (field: Field) => (timer.current ? saveNow(field) : running.current);

  const building = view.status === "building";
  const reading = view.documents.some((d) => d.status === "ready" || d.status === "reading");
  usePoll(building || reading);

  // Moves on when a build that ran while this page was open is done.
  const firstBuilt = useRef(builtAt);
  const sawBuilding = useRef(false);
  useEffect(() => {
    if (view.status === "building") sawBuilding.current = true;
    else if (view.status === "ready" && (sawBuilding.current || builtAt !== firstBuilt.current)) router.push(OUTREACH_PROFILE);
  }, [view.status, builtAt, router]);

  // The address bar keeps no trace of the way back from Google, so a reload does not repeat it.
  useEffect(() => {
    if (connect) window.history.replaceState(null, "", OUTREACH_START);
  }, [connect]);

  const files = uploads.usable;
  const using = [
    ...(files ? [files === 1 ? "1 file" : `${files} files`] : []),
    ...(inputs.notes.trim() ? ["your notes"] : []),
    ...(inputs.website.trim() && siteOk(inputs.website) ? ["the website"] : []),
    ...(inputs.useEmail ? ["your email"] : []),
  ];
  const failed = error ?? (view.status === "failed" ? (view.error ?? "The list could not be built.") : null);

  function build() {
    if (!siteOk(inputs.website)) {
      setSiteBad(true);
      site.current?.focus();
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    ask(async () => {
      setError(null);
      const r = await settle(buildAction(payload(latest.current)), "The app could not be reached. Check your connection and try again.");
      if (r.error !== undefined) setError(r.error);
      else {
        router.refresh();
        window.scrollTo({ top: 0 });
      }
    });
  }

  if (building) return <Building view={view} company={inputs.company} />;

  const hasList = !!view.profile || view.clients.length > 0;
  /** Everything is there but the search itself, so that comes first on the page. */
  const toSearch = !!view.profile && !view.leads && !view.searching && !failed;
  const companies = `${view.clients.length} ${view.clients.length === 1 ? "company" : "companies"}`;
  const savedAt = (field: Field) => (save?.field === field ? save : null);
  return (
    <main className="qs-page" data-testid="start">
      <div className="qs-head">
        <h1>Who are the leads for?</h1>
        <Steps at={1} hasList={hasList} hasLeads={view.leads > 0 || view.searching} />
      </div>

      <div className="qs-who">
        <label className="qs-cell">
          <span className="qs-cell-top">
            <span>Company</span>
            <Saved save={savedAt("company")} />
          </span>
          <input
            value={inputs.company}
            onChange={(e) => change("company", e.target.value)}
            onBlur={() => void flush("company")}
            maxLength={120}
            placeholder="Company name"
            autoComplete="off"
            data-testid="company"
          />
        </label>
        <label className="qs-cell">
          <span className="qs-cell-top">
            <span>Website</span>
            {siteBad ? (
              <span className="qs-bad" role="alert" id="site-bad">
                {BAD_SITE}
              </span>
            ) : (
              <Saved save={savedAt("website")} />
            )}
          </span>
          <input
            ref={site}
            value={inputs.website}
            onChange={(e) => change("website", e.target.value)}
            onBlur={() => {
              setSiteBad(!siteOk(latest.current.website));
              void flush("website");
            }}
            aria-invalid={siteBad || undefined}
            aria-describedby={siteBad ? "site-bad" : undefined}
            maxLength={300}
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            placeholder="company.com"
            data-testid="website"
          />
        </label>
      </div>

      {toSearch ? (
        <div className="qs-already qs-next" data-testid="has-list">
          <p>
            <strong>{view.clients.length > 0 ? `The list is ready, with ${companies} on it.` : "Who to look for is ready."}</strong> Check it, then press Find leads.
          </p>
          <Link className="qs-btn qs-go" href={OUTREACH_PROFILE} data-testid="check-list">
            Check the list
          </Link>
        </div>
      ) : (
        hasList && (
          <p className="qs-already" data-testid="has-list">
            <span>{view.clients.length > 0 ? `This company already has a list of ${companies}.` : "This company is already set up."}</span>
            <Link href={OUTREACH_PROFILE}>See the list</Link>
          </p>
        )
      )}

      <div className="qs-ask">
        <h2>What do you know about its clients?</h2>
        <p>Add any of these. We turn them into a client list, then find companies like the ones on it.</p>
      </div>

      <div className="qs-ways">
        <Documents uploads={uploads} />
        <Notes value={inputs.notes} onChange={(v) => change("notes", v)} onBlur={() => void flush("notes")} saved={<Saved save={savedAt("notes")} />} />
        <EmailScan
          gmail={view.gmail}
          email={email}
          actingAs={actingAs}
          company={inputs.company}
          failed={connect === "failed"}
          on={inputs.useEmail}
          onChange={(v) => {
            change("useEmail", v);
            void saveNow("useEmail");
          }}
          beforeLeaving={() => flush("notes")}
        />
      </div>

      <div className="qs-bar">
        {failed && (
          <p className="qs-stopped" role="alert" data-testid="build-error">
            <Icon name="no" size={14} />
            {failed}
          </p>
        )}
        <p className="qs-bar-text" data-testid="using">
          {uploads.sending ? (
            <>Sending {uploads.sending === 1 ? "1 file" : `${uploads.sending} files`}. You can build once {uploads.sending === 1 ? "it is" : "they are"} here.</>
          ) : using.length ? (
            <>
              <span>We will use </span>
              <strong>{listed(using)}</strong>
              <span>{hasList ? ". Building again adds to the list and keeps what you changed." : ". You check the list before any search."}</span>
            </>
          ) : (
            "Add a website, a document or a few notes to start."
          )}
        </p>
        <button type="button" className={`qs-btn ${toSearch ? "qs-outline" : "qs-go"}`} onClick={build} disabled={asking || !using.length || uploads.sending > 0} data-testid="build">
          {asking ? "Starting" : failed ? "Try again" : hasList ? "Build the list again" : "Build the client list"}
        </button>
      </div>
    </main>
  );
}

/** A quiet word next to the field that was typed in last. */
function Saved({ save }: { save: SaveState | null }) {
  return (
    <span className={save?.state === "failed" ? "qs-bad" : "qs-saved"} role="status">
      {save?.state === "saving" && "Saving"}
      {save?.state === "saved" && (
        <>
          <Icon name="yes" size={12} />
          Saved
        </>
      )}
      {save?.state === "failed" && save.text}
    </span>
  );
}
