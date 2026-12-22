"use client";

import { Dictate } from "@/components/dictate";
import { useState, useTransition } from "react";
import { Button, Card, inputClass } from "@/components/ui";
import type { VoiceNotes } from "@/lib/types";
import { saveNotesAction } from "./actions";

const FIELDS: { key: Exclude<keyof VoiceNotes, "avoid" | "unconfirmed">; label: string }[] = [
  { key: "offer", label: "What you offer, as you would say it to a stranger" },
  { key: "proof", label: "Proof a draft may mention (clients, results, credentials)" },
  { key: "opening", label: "Opening" },
  { key: "length", label: "Length" },
  { key: "tone", label: "Tone" },
  { key: "ask", label: "How the ask is made" },
];

export function NotesEditor({ notes, starter = false }: { notes: VoiceNotes; starter?: boolean }) {
  const [v, setV] = useState(notes);
  const [avoid, setAvoid] = useState(notes.avoid.join("\n"));
  const [msg, setMsg] = useState<string>();
  const [pending, start] = useTransition();
  const guessed = (key: string) => v.unconfirmed?.some((u) => u === key) ?? false;
  const confirm = (key: string, notes = v) => ({ ...notes, unconfirmed: notes.unconfirmed?.filter((u) => u !== key) });
  return (
    <Card
      title={starter ? "Starting voice" : "Voice notes"}
      description={
        starter
          ? "Drafts use this voice until you change it. Say what you offer, edit anything that does not sound like you, then save."
          : "Used in every drafting prompt. Correct anything that is not how you write."
      }
    >
      <div className="flex flex-col gap-3">
        {FIELDS.map((f) => (
          <div key={f.key} className="flex flex-col gap-1 text-sm">
            <label className="flex flex-col gap-1">
              <span className="font-medium">{f.label}</span>
              <Dictate>
                <textarea className={inputClass} rows={2} value={v[f.key] ?? ""} onChange={(e) => setV(confirm(f.key, { ...v, [f.key]: e.target.value }))} />
              </Dictate>
            </label>
            {guessed(f.key) && (
              <div className="flex flex-wrap items-center gap-3 rounded-md bg-amber-50 p-2 text-amber-900" data-testid={`unconfirmed-${f.key}`}>
                <span>This is a guess. Drafts leave it out until you correct or confirm it, then save.</span>
                <button type="button" className="underline" onClick={() => setV(confirm(f.key))}>This is right</button>
              </div>
            )}
          </div>
        ))}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Phrases to avoid (one per line)</span>
          <Dictate>
            <textarea className={inputClass} rows={3} value={avoid} onChange={(e) => setAvoid(e.target.value)} />
          </Dictate>
        </label>
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await saveNotesAction({ ...v, avoid: avoid.split("\n").map((s) => s.trim()).filter(Boolean) });
                setMsg(res.ok ? "Saved" : res.error);
              })
            }
          >
            Save notes
          </Button>
          {msg && <span className="text-sm text-zinc-600">{msg}</span>}
        </div>
      </div>
    </Card>
  );
}
