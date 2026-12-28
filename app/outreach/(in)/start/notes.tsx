"use client";

import { useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { ClientRelation } from "@/lib/types";
import { Icon } from "./icons";

/** Each prompt adds a line to start from. The colours are the ones the client list uses. */
const PROMPTS: { relation: ClientRelation; label: string; line: string }[] = [
  { relation: "current", label: "Works with now", line: "Works with now: " },
  { relation: "talking", label: "In talks with", line: "In talks with: " },
  { relation: "past", label: "Worked with before", line: "Worked with before: " },
  { relation: "example", label: "Wants to reach", line: "Wants to reach: " },
];

/** Way 2: what came up in a call, in the user's own words. */
export function Notes({ value, onChange, onBlur, saved }: { value: string; onChange: (v: string) => void; onBlur: () => void; saved: ReactNode }) {
  const area = useRef<HTMLTextAreaElement>(null);

  function start(line: string) {
    const el = area.current;
    if (!el) return;
    // A line that was started and left empty is used again.
    const at = value.split("\n").findIndex((l) => l.trim() === line.trim());
    if (at >= 0) {
      const end = value.split("\n").slice(0, at + 1).join("\n").length;
      el.focus();
      el.setSelectionRange(end, end);
      return;
    }
    const text = value.trimEnd();
    const next = `${text}${text ? "\n" : ""}${line}`;
    // On the page before the cursor moves, so the next key lands after the new line.
    flushSync(() => onChange(next));
    el.focus();
    el.setSelectionRange(next.length, next.length);
    el.scrollTop = el.scrollHeight;
  }

  return (
    <section className="qs-way" data-source="notes" aria-labelledby="way-notes">
      <header className="qs-way-head">
        <span className="qs-tile">
          <Icon name="pen" />
        </span>
        <div>
          <h3 id="way-notes">Notes</h3>
          <p>Anything that came up in a call with them.</p>
        </div>
        <span className="qs-way-saved">{saved}</span>
      </header>
      <div className="qs-way-in qs-way-notes">
        <div className="qs-prompts" role="group" aria-label="Lines to start from">
          {PROMPTS.map((p) => (
            <button key={p.relation} type="button" data-relation={p.relation} onClick={() => start(p.line)}>
              {p.label}
            </button>
          ))}
        </div>
        <textarea
          ref={area}
          className="qs-pad"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          maxLength={20000}
          aria-labelledby="way-notes"
          placeholder="Click one above to start a line, or write it as you would tell a colleague."
          data-testid="notes"
        />
      </div>
    </section>
  );
}
