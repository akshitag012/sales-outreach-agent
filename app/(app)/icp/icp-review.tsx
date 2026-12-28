"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Dictate } from "@/components/dictate";
import { Badge, Button, Card, inputClass } from "@/components/ui";
import { SECTION_KEYS, diffSections, lineKey } from "@/lib/icp-diff";
import {
  ICP_SECTION_LABELS,
  type ContactLine,
  type GapQuestion,
  type IcpLine,
  type IcpRevision,
  type IcpSample,
  type IcpSections,
} from "@/lib/types";
import { discardDraftAction, draftIcpAction, reviseIcpAction, sampleCompaniesAction, saveIcpAction } from "./actions";
import { EvidenceBadge } from "./evidence-badge";

export type IcpReviewProps = {
  kind: "draft" | "saved";
  version: number;
  sections: IcpSections;
  gapQuestions: GapQuestion[];
  source: "discovery" | "questionnaire" | "setup";
  samples: IcpSample[] | null;
  revision: IcpRevision | null;
  /** A saved version exists, so a draft can be discarded. */
  hasSaved: boolean;
};

type Vote = { vote?: "up" | "down"; note?: string };
type Busy = "samples" | "revise" | "save" | "answers";

function Working({ text }: { text: string }) {
  return (
    <p className="mt-3 flex items-center gap-2 text-sm text-zinc-600" role="status" data-testid="working">
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-700" aria-hidden />
      {text}
    </p>
  );
}

function ErrorNote({ message }: { message: string }) {
  return (
    <p className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert" data-testid="action-error">
      {message}
    </p>
  );
}

/**
 * The ICP as one readable page, with two ways to correct it: react to sample companies the ICP would
 * pick, and say (or type) what should change. Both redraft the ICP and highlight what changed.
 */
export function IcpReview(p: IcpReviewProps) {
  const [votes, setVotes] = useState<Record<string, Vote>>(() =>
    Object.fromEntries((p.samples ?? []).filter((s) => s.vote).map((s) => [s.id, { vote: s.vote, note: s.note }])),
  );
  const [request, setRequest] = useState("");
  const [questions, setQuestions] = useState<GapQuestion[]>(p.gapQuestions);
  const [error, setError] = useState<{ area: Busy; message: string }>();
  const [busy, setBusy] = useState<Busy | null>(null);
  const [, start] = useTransition();

  const diff = useMemo(() => (p.revision ? diffSections(p.revision.baseSections, p.sections) : null), [p.revision, p.sections]);
  const rated = Object.values(votes).filter((v) => v.vote).length;

  // Progress is set before the transition starts: state set inside a transition only shows once it ends,
  // which made a 10 to 20 second model call look like a click that did nothing.
  const run = (what: Busy, fn: () => Promise<{ error?: string } | void>) => {
    if (busy) return;
    setError(undefined);
    setBusy(what);
    start(async () => {
      try {
        const res = await fn();
        if (res && res.error) setError({ area: what, message: res.error });
        else if (what === "revise") window.scrollTo({ top: 0, behavior: "smooth" });
      } catch {
        setError({ area: what, message: "Something went wrong and nothing was changed. Check your connection and try again." });
      } finally {
        setBusy(null);
      }
    });
  };

  const revise = () =>
    run("revise", async () => {
      const res = await reviseIcpAction({
        request,
        votes: Object.entries(votes).map(([id, v]) => ({ id, vote: v.vote, note: v.note })),
      });
      if (!res.error) {
        setRequest("");
        setVotes({});
      }
      return res;
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        {p.kind === "draft" ? <Badge tone="amber">Draft, not saved</Badge> : <Badge>Version {p.version}</Badge>}
        <Link href="/icp?step=edit" className="text-sm underline">Edit lines directly</Link>
        <Link href="/icp?step=clients" className="text-sm underline">Review clients</Link>
        {p.kind === "draft" && (
          <div className="ml-auto flex items-center gap-3">
            {p.hasSaved && (
              <form action={discardDraftAction}>
                <button className="text-sm underline">Discard changes</button>
              </form>
            )}
            <Button
              type="button"
              disabled={busy !== null}
              onClick={() => run("save", () => saveIcpAction({ sections: p.sections, gapQuestions: questions, source: p.source }))}
            >
              {busy === "save" ? "Saving..." : "Save ICP"}
            </Button>
          </div>
        )}
      </div>

      {error && (error.area === "save" || error.area === "answers") && <ErrorNote message={error.message} />}

      {p.revision && diff && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950" data-testid="revision-summary">
          <p className="font-medium">Redrafted from your feedback</p>
          <p className="mt-1">{p.revision.summary}</p>
          <p className="mt-1 text-amber-800">
            {diff.added.size} line{diff.added.size === 1 ? "" : "s"} new or changed
            {diff.removed.length > 0 && `, ${diff.removed.length} removed`}
            {p.revision.basedOnVersion > 0 ? ` since version ${p.revision.basedOnVersion}` : ""}. Changes are highlighted below. Save to
            keep them as a new version.
          </p>
          {diff.removed.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-amber-800" data-testid="removed-lines">
              {diff.removed.map((r, i) => (
                <li key={i}>
                  <span className="line-through">{display(r.section, r.line)}</span> ({ICP_SECTION_LABELS[r.section]})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {p.kind === "draft" && !p.revision && questions.length > 0 && (
        <Card title="Questions about the gaps" description="Answer what you can, by typing or with the microphone. Answers become evidence for the lines they inform.">
          <div className="flex flex-col gap-4">
            {questions.map((q, i) => (
              <label key={q.id} className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-zinc-800">{q.question}</span>
                <Dictate>
                  <textarea
                    className={inputClass}
                    rows={2}
                    value={q.answer ?? ""}
                    aria-label={q.question}
                    onChange={(e) => setQuestions((qs) => qs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
                  />
                </Dictate>
              </label>
            ))}
            {p.source === "discovery" && (
              <div>
                <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => run("answers", () => draftIcpAction(questions))}>
                  {busy === "answers" ? "Updating..." : "Update the draft with my answers"}
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <IcpSummary sections={p.sections} changed={diff?.added ?? null} />

        <div className="flex flex-col gap-6">
          <Card
            title="Check it with sample companies"
            description="Companies this ICP would pick. Say which are right and which are wrong; it is often easier than writing rules."
          >
            {(p.samples ?? []).length === 0 ? (
              <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => run("samples", sampleCompaniesAction)}>
                {busy === "samples" ? "Finding companies..." : "Show 5 sample companies"}
              </Button>
            ) : (
              <>
                <ul className="flex flex-col gap-3">
                  {p.samples!.map((s) => {
                    const v = votes[s.id] ?? {};
                    const setVote = (vote: "up" | "down") =>
                      setVotes((all) => ({ ...all, [s.id]: { ...v, vote: v.vote === vote ? undefined : vote } }));
                    return (
                      <li key={s.id} className="rounded-md border border-zinc-100 p-3" data-testid="sample-company">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-medium text-zinc-900">
                              {s.company}
                              {s.domain && <span className="ml-2 text-xs font-normal text-zinc-500">{s.domain}</span>}
                            </p>
                            <p className="text-xs text-zinc-600">{s.reason}</p>
                          </div>
                          <div className="flex shrink-0 gap-1">
                            <VoteButton label={`Good fit: ${s.company}`} active={v.vote === "up"} onClick={() => setVote("up")} tone="up" />
                            <VoteButton label={`Not a fit: ${s.company}`} active={v.vote === "down"} onClick={() => setVote("down")} tone="down" />
                          </div>
                        </div>
                        {v.vote && (
                          <Dictate className="mt-2">
                            <input
                              className={inputClass}
                              value={v.note ?? ""}
                              placeholder={v.vote === "down" ? "Why not? (optional)" : "What makes it a good fit? (optional)"}
                              aria-label={`Why, for ${s.company}`}
                              onChange={(e) => setVotes((all) => ({ ...all, [s.id]: { ...v, note: e.target.value } }))}
                            />
                          </Dictate>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  className="mt-3 text-sm text-zinc-600 underline"
                  disabled={busy !== null}
                  onClick={() => run("samples", sampleCompaniesAction)}
                >
                  {busy === "samples" ? "Finding companies..." : "Show 5 different companies"}
                </button>
                <p className="mt-2 text-xs text-zinc-500">Examples to test the ICP, named by the model. They are not researched leads.</p>
              </>
            )}
            {busy === "samples" && <Working text="Finding 5 companies your ICP would pick. This takes about 10 seconds." />}
            {error?.area === "samples" && <ErrorNote message={error.message} />}
          </Card>

          <Card title="What should change?" description="Say it in your own words. Click the microphone to talk instead of typing.">
            <Dictate>
              <textarea
                className={inputClass}
                rows={5}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                aria-label="What should change?"
                placeholder="For example: we only sell to companies in Bengaluru and Pune, never to agencies, and the person who signs is usually the CHRO."
              />
            </Dictate>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button type="button" disabled={busy !== null || (!request.trim() && rated === 0)} onClick={revise}>
                {busy === "revise" ? "Redrafting..." : "Redraft ICP"}
              </Button>
              {rated > 0 && busy !== "revise" && (
                <span className="text-xs text-zinc-500">
                  Uses your {rated} rating{rated === 1 ? "" : "s"} of sample companies
                  {request.trim() ? " and what you wrote" : ""}.
                </span>
              )}
            </div>
            {busy === "revise" && <Working text="Redrafting your ICP. This takes about 20 seconds; the changes will be highlighted at the top." />}
            {error?.area === "revise" && <ErrorNote message={error.message} />}
          </Card>
        </div>
      </div>
    </div>
  );
}

function VoteButton({ label, active, onClick, tone }: { label: string; active: boolean; onClick: () => void; tone: "up" | "down" }) {
  const on = tone === "up" ? "bg-green-600 text-white border-green-600" : "bg-red-600 text-white border-red-600";
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      className={`flex h-8 w-8 items-center justify-center rounded-md border text-base ${active ? on : "border-zinc-200 text-zinc-600 hover:bg-zinc-50"}`}
    >
      <span aria-hidden>{tone === "up" ? "👍" : "👎"}</span>
    </button>
  );
}

function display(section: keyof IcpSections, l: IcpLine) {
  if (section === "whoToContact") {
    const c = l as ContactLine;
    return `${c.title} (${c.subPersona}), cares about ${c.caresAbout}`;
  }
  return l.text;
}

/** The six sections as one page you can read top to bottom. */
export function IcpSummary({ sections, changed }: { sections: IcpSections; changed: Set<string> | null }) {
  const mark = (k: keyof IcpSections, l: IcpLine) => !!changed?.has(lineKey(k, l));
  return (
    <article className="rounded-lg border border-zinc-200 bg-white p-6" data-testid="icp-summary">
      {SECTION_KEYS.map((k) => (
        <section key={k} className="border-b border-zinc-100 py-4 first:pt-0 last:border-0 last:pb-0">
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-500">{ICP_SECTION_LABELS[k]}</h3>
          {sections[k].length === 0 && <p className="text-sm text-zinc-400">Nothing yet</p>}
          {k === "moreLikeThis" ? (
            <ul className="flex flex-wrap gap-2" data-testid={`section-${k}`}>
              {sections[k].map((l, i) => (
                <li
                  key={i}
                  data-testid={mark(k, l) ? "changed-line" : "icp-chip"}
                  className={`rounded-full border px-3 py-1 text-sm ${mark(k, l) ? "border-amber-300 bg-amber-50" : "border-zinc-200"}`}
                  title={l.evidence.type === "client" ? `Client: ${l.evidence.label ?? ""}` : undefined}
                >
                  {l.text}
                  {l.evidence.type !== "client" && (
                    <span className="ml-2">
                      <EvidenceBadge evidence={l.evidence} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="flex flex-col gap-2" data-testid={`section-${k}`}>
              {sections[k].map((l, i) => (
                <li
                  key={i}
                  data-testid="icp-line"
                  data-changed={mark(k, l) ? "true" : undefined}
                  className={`flex items-start justify-between gap-3 rounded-md text-sm ${mark(k, l) ? "-mx-2 bg-amber-50 px-2 py-1 ring-1 ring-amber-200" : ""}`}
                >
                  <span className="text-zinc-800">
                    {k === "whoToContact" ? (
                      <>
                        <strong>{(l as ContactLine).title}</strong> ({(l as ContactLine).subPersona}), cares about {(l as ContactLine).caresAbout}
                      </>
                    ) : (
                      l.text
                    )}
                    {mark(k, l) && (
                      <span className="ml-2 text-xs font-medium text-amber-700" data-testid="changed-line">
                        Changed
                      </span>
                    )}
                  </span>
                  <EvidenceBadge evidence={l.evidence} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </article>
  );
}
