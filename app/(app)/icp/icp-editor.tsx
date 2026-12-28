"use client";

import { Dictate } from "@/components/dictate";
import { useState, useTransition } from "react";
import { Button, Card, inputClass } from "@/components/ui";
import { ICP_SECTION_LABELS, type ContactLine, type GapQuestion, type IcpLine, type IcpSections } from "@/lib/types";
import { draftIcpAction, saveIcpAction } from "./actions";
import { EvidenceBadge } from "./evidence-badge";

const KEYS = Object.keys(ICP_SECTION_LABELS) as (keyof IcpSections)[];

const HINTS: Record<keyof IcpSections, string> = {
  whoWeSellTo: "Company types, sizes and sectors.",
  moreLikeThis: "Clients you want more of, up to 50. New leads that are already here are skipped.",
  whyNowSignals: "What is happening at a company when it buys.",
  whoToContact: "Job titles, the type of buyer each is, and what they care about.",
  exclusions: "Company types to avoid.",
  fitScoreRule: "How to score a new company from 1 to 5.",
};

export function IcpEditor({
  initial,
  gapQuestions: initialQuestions,
  source,
  canRedraft,
}: {
  initial: IcpSections;
  gapQuestions: GapQuestion[];
  source: "discovery" | "questionnaire" | "setup";
  canRedraft: boolean;
}) {
  const [sections, setSections] = useState<IcpSections>(initial);
  const [questions, setQuestions] = useState<GapQuestion[]>(initialQuestions);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  const userEvidence = (key: keyof IcpSections) =>
    source === "questionnaire"
      ? { type: "answer" as const, ref: key, label: "Your answer" }
      : { type: "answer" as const, label: "Added by you" };

  function update<K extends keyof IcpSections>(key: K, i: number, patch: Partial<IcpSections[K][number]>) {
    setSections((s) => ({ ...s, [key]: s[key].map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  }
  function remove(key: keyof IcpSections, i: number) {
    setSections((s) => ({ ...s, [key]: s[key].filter((_, j) => j !== i) }));
  }
  function add(key: keyof IcpSections) {
    const base: IcpLine = { text: "", evidence: userEvidence(key) };
    const line: IcpLine | ContactLine =
      key === "whoToContact" ? { ...base, title: "", subPersona: "", caresAbout: "" } : base;
    setSections((s) => ({ ...s, [key]: [...s[key], line] }));
  }

  function clean(): IcpSections {
    const out = { ...sections };
    for (const k of KEYS) {
      if (k === "whoToContact") {
        out.whoToContact = sections.whoToContact
          .map((l) => ({ ...l, text: l.title || l.text }))
          .filter((l) => l.title.trim() && l.subPersona.trim() && l.caresAbout.trim());
      } else {
        (out[k] as IcpLine[]) = (sections[k] as IcpLine[]).filter((l) => l.text.trim());
      }
    }
    return out;
  }

  const save = () =>
    start(async () => {
      setError(undefined);
      const res = await saveIcpAction({ sections: clean(), gapQuestions: questions, source });
      if (res?.error) setError(res.error);
    });

  const redraft = () =>
    start(async () => {
      setError(undefined);
      const res = await draftIcpAction(questions);
      if (res.error) setError(res.error);
    });

  return (
    <div className="flex flex-col gap-6">
      {questions.length > 0 && (
        <Card
          title="Questions about the gaps"
          description="Answer what you can. Answers become evidence for the lines they inform."
        >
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
                    onChange={(e) =>
                      setQuestions((qs) => qs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))
                    }
                  />
                </Dictate>
              </label>
            ))}
            {canRedraft && (
              <div>
                <Button type="button" variant="secondary" onClick={redraft} disabled={pending}>
                  Update the draft with my answers
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      {KEYS.map((key) => (
        <Card key={key} title={ICP_SECTION_LABELS[key]} description={HINTS[key]}>
          <ul className="flex flex-col gap-3" data-testid={`section-${key}`}>
            {sections[key].map((line, i) => (
              <li key={i} className="flex flex-col gap-2 rounded-md border border-zinc-100 p-2" data-testid="icp-line">
                {key === "whoToContact" ? (
                  <div className="grid gap-2 md:grid-cols-3">
                    <Dictate>
                      <input
                        className={inputClass}
                        placeholder="Job title"
                        aria-label="Job title"
                        value={(line as ContactLine).title}
                        onChange={(e) => update("whoToContact", i, { title: e.target.value })}
                      />
                    </Dictate>
                    <Dictate>
                      <input
                        className={inputClass}
                        placeholder="Sub persona"
                        aria-label="Sub persona"
                        value={(line as ContactLine).subPersona}
                        onChange={(e) => update("whoToContact", i, { subPersona: e.target.value })}
                      />
                    </Dictate>
                    <Dictate>
                      <input
                        className={inputClass}
                        placeholder="Cares about"
                        aria-label="Cares about"
                        value={(line as ContactLine).caresAbout}
                        onChange={(e) => update("whoToContact", i, { caresAbout: e.target.value })}
                      />
                    </Dictate>
                  </div>
                ) : (
                  <Dictate>
                    <input
                      className={inputClass}
                      aria-label={`${ICP_SECTION_LABELS[key]} line`}
                      value={line.text}
                      onChange={(e) => update(key, i, { text: e.target.value })}
                    />
                  </Dictate>
                )}
                <div className="flex items-center justify-between">
                  <EvidenceBadge evidence={line.evidence} />
                  <button type="button" className="text-xs text-zinc-500 hover:text-red-600" onClick={() => remove(key, i)}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="mt-3 text-sm text-zinc-700 underline"
            onClick={() => add(key)}
            aria-label={`Add line to ${ICP_SECTION_LABELS[key]}`}
          >
            Add line
          </button>
        </Card>
      ))}

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="sticky bottom-0 flex gap-3 border-t border-zinc-200 bg-zinc-50 py-4">
        <Button type="button" onClick={save} disabled={pending}>
          {pending ? "Saving..." : "Save ICP"}
        </Button>
      </div>
    </div>
  );
}
