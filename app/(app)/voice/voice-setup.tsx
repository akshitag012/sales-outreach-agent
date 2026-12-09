"use client";

import { Dictate } from "@/components/dictate";
import { useState, useTransition } from "react";
import { Button, Card, inputClass } from "@/components/ui";
import type { VoiceCandidate } from "@/lib/services/voice";
import { findCandidatesAction, learnVoiceAction, saveHookAction } from "./actions";

const MIN = 5;

export function VoiceSetup({ initialHook }: { initialHook?: string | null }) {
  const [mode, setMode] = useState<"learned" | "hook">(initialHook ? "hook" : "learned");
  const [candidates, setCandidates] = useState<VoiceCandidate[] | null>(null);
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [pasted, setPasted] = useState<string[]>(["", "", ""]);
  const [hook, setHook] = useState(initialHook ?? "");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  const find = () =>
    start(async () => {
      setError(undefined);
      const res = await findCandidatesAction();
      if (!res.ok) return setError(res.error);
      setCandidates(res.data ?? []);
      setKept(new Set((res.data ?? []).map((c) => c.gmailMessageId)));
    });

  const learn = () =>
    start(async () => {
      setError(undefined);
      const res = await learnVoiceAction({
        gmailMessageIds: [...kept],
        pasted: pasted.filter((p) => p.trim()).map((body) => ({ body })),
      });
      if (!res.ok) setError(res.error);
    });

  const saveHook = () =>
    start(async () => {
      setError(undefined);
      const res = await saveHookAction(hook);
      if (!res.ok) setError(res.error);
    });

  const needsPaste = candidates !== null && candidates.length < MIN;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex gap-2" role="tablist">
        <Button type="button" variant={mode === "learned" ? "primary" : "secondary"} onClick={() => setMode("learned")}>
          Learn from my sent emails
        </Button>
        <Button type="button" variant={mode === "hook" ? "primary" : "secondary"} onClick={() => setMode("hook")}>
          Use a hook idea
        </Button>
      </div>

      {mode === "learned" && (
        <>
          <Card
            title="Your outreach emails that got a reply"
            description="We look at first emails you sent to people outside your company in the last 6 months that got a reply, and show the 10 strongest. Remove any that are not typical of you. Only the ones you keep are stored."
          >
            {candidates === null ? (
              <Button type="button" onClick={find} disabled={pending}>
                {pending ? "Searching..." : "Find my outreach emails"}
              </Button>
            ) : (
              <ul className="flex flex-col gap-3" data-testid="voice-candidates">
                {candidates.map((c) => (
                  <li key={c.gmailMessageId} className="rounded-md border border-zinc-200 p-3">
                    <label className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={kept.has(c.gmailMessageId)}
                        aria-label={`Keep ${c.subject}`}
                        onChange={(e) =>
                          setKept((k) => {
                            const n = new Set(k);
                            if (e.target.checked) n.add(c.gmailMessageId);
                            else n.delete(c.gmailMessageId);
                            return n;
                          })
                        }
                      />
                      <span className="flex-1">
                        <span className="block text-sm font-medium">{c.subject}</span>
                        <span className="block text-xs text-zinc-500">
                          To {c.to} · {c.words} words · reply after {Math.round(c.replyHours)} h
                        </span>
                        <span className="mt-2 block whitespace-pre-line text-sm text-zinc-700">{c.body}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {needsPaste && (
            <Card
              title="Paste a few examples"
              description={`We found ${candidates!.length} outreach email${candidates!.length === 1 ? "" : "s"} with a reply, which is not enough to learn from. Paste a few first emails you have sent that you were happy with.`}
            >
              <div className="flex flex-col gap-3" data-testid="paste-examples">
                {pasted.map((p, i) => (
                  <Dictate key={i}>
                    <textarea
                      className={inputClass}
                      rows={5}
                      value={p}
                      aria-label={`Pasted example ${i + 1}`}
                      onChange={(e) => setPasted((ps) => ps.map((x, j) => (j === i ? e.target.value : x)))}
                    />
                  </Dictate>
                ))}
                {pasted.length < 10 && (
                  <button type="button" className="self-start text-sm underline" onClick={() => setPasted((p) => [...p, ""])}>
                    Add another
                  </button>
                )}
              </div>
            </Card>
          )}

          {candidates !== null && (
            <div>
              <Button type="button" onClick={learn} disabled={pending || (kept.size === 0 && !pasted.some((p) => p.trim()))}>
                {pending ? "Learning..." : "Learn my voice"}
              </Button>
            </div>
          )}
        </>
      )}

      {mode === "hook" && (
        <Card
          title="Hook idea"
          description="Describe the hook every first message should use. For example: open with a 3 question quiz about the lead's organisation and make the quiz the reason to reply."
        >
          <Dictate>
            <textarea className={inputClass} rows={4} value={hook} aria-label="Hook idea" onChange={(e) => setHook(e.target.value)} />
          </Dictate>
          <Button type="button" className="mt-3" onClick={saveHook} disabled={pending}>
            Save hook
          </Button>
        </Card>
      )}

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    </div>
  );
}
