"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode, type RefCallback } from "react";
import { signalOf } from "@/lib/signals";
import type { EvidenceRef } from "@/lib/types";
import { Icon } from "../start/icons";
import { BY_USER, type Contact, type Edits, type Line, type LineSection } from "./edits";

let made = 0;
const newKey = () => `new${++made}`;
const MAX_LINES = 20;

/** Who the search looks for, as short lines that are edited where they stand. */
export function Who({ edits, onChange, company }: { edits: Edits; onChange: (e: Edits) => void; company: string | null }) {
  // The line to put the cursor in once it is on the page.
  const [focus, setFocus] = useState<string | null>(null);
  const them = company ?? "the company";

  const setLines = (section: LineSection, lines: Line[]) => onChange({ ...edits, [section]: lines });
  const setContacts = (whoToContact: Contact[]) => onChange({ ...edits, whoToContact });

  const lines = (section: LineSection, one: string, placeholder: string, mark?: (l: Line) => ReactNode) => (
    <Lines
      lines={edits[section]}
      one={one}
      placeholder={placeholder}
      mark={mark}
      focus={focus}
      onFocusNext={setFocus}
      onChange={(l) => setLines(section, l)}
      testid={section}
    />
  );

  function addContact() {
    const key = newKey();
    setContacts([...edits.whoToContact, { key, title: "", caresAbout: "", subPersona: "", evidence: BY_USER }]);
    setFocus(key);
  }
  const changeContact = (key: string, p: Partial<Contact>) => setContacts(edits.whoToContact.map((c) => (c.key === key ? { ...c, evidence: BY_USER, ...p } : c)));

  return (
    <section className="qs-half" aria-labelledby="the-who">
      <header className="qs-half-head">
        <h2 id="the-who">Who to look for</h2>
        <p>Click any line to change it. Dashed lines are guesses until you keep or change them.</p>
      </header>

      <Part title="Kinds of company">{lines("whoWeSellTo", "kind of company", "Restaurant chains with 20 or more outlets")}</Part>

      <Part title="People to contact">
        <ul className="qs-lines">
          {edits.whoToContact.map((c) => (
            <li key={c.key} data-guess={c.evidence.type === "guess" || undefined} data-testid="contact">
              <div className="qs-person">
                <Grow value={c.title} label="Job title" placeholder="Job title" focus={focus === c.key} onChange={(title) => changeContact(c.key, { title, subPersona: title })} strong />
                <span className="qs-cares">cares about</span>
                <Grow value={c.caresAbout} label={`What a ${c.title || "person in this job"} cares about`} placeholder="keeping new managers" onChange={(caresAbout) => changeContact(c.key, { caresAbout })} />
              </div>
              <End evidence={c.evidence} name={c.title || "this person"} onKeep={() => changeContact(c.key, {})} onRemove={() => setContacts(edits.whoToContact.filter((x) => x.key !== c.key))} />
            </li>
          ))}
        </ul>
        {edits.whoToContact.length < MAX_LINES && <Add label="Add a job title" onClick={addContact} />}
      </Part>

      <Part title="Good reasons to write now">
        {lines("whyNowSignals", "reason", "Opened a new site", (l) => (
          <i className="qs-dot" data-kind={signalOf(l.text) ?? "none"} />
        ))}
      </Part>

      <Part title="Leave out">
        {lines("exclusions", "kind to leave out", "Companies with fewer than 50 staff", () => (
          <Icon name="avoid" size={14} />
        ))}
      </Part>

      <Part title="In every draft">
        <div className="qs-letter">
          <label>
            <span>What {them} sells</span>
            <Grow
              value={edits.offer}
              placeholder="We run two week onboarding programmes for restaurant teams."
              onChange={(offer) => onChange({ ...edits, offer })}
              maxLength={400}
              testid="offer"
            />
          </label>
          <label>
            <span>Signed by</span>
            <input value={edits.senderName} onChange={(e) => onChange({ ...edits, senderName: e.target.value })} placeholder="Your name" maxLength={80} data-testid="sender" />
          </label>
        </div>
      </Part>
    </section>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="qs-part">
    <h3>{title}</h3>
    {children}
  </section>
);

const Add = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className="qs-add" onClick={onClick}>
    <Icon name="plus" size={12} />
    {label}
  </button>
);

function Lines({
  lines,
  one,
  placeholder,
  mark,
  focus,
  onFocusNext,
  onChange,
  testid,
}: {
  lines: Line[];
  one: string;
  placeholder: string;
  mark?: (l: Line) => ReactNode;
  focus: string | null;
  onFocusNext: (key: string) => void;
  onChange: (l: Line[]) => void;
  testid: string;
}) {
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const change = (key: string, p: Partial<Line>) => onChange(lines.map((l) => (l.key === key ? { ...l, evidence: BY_USER, ...p } : l)));
  function addAfter(i: number) {
    if (lines.length >= MAX_LINES) return;
    const key = newKey();
    onChange([...lines.slice(0, i + 1), { key, text: "", evidence: BY_USER }, ...lines.slice(i + 1)]);
    onFocusNext(key);
  }
  function remove(i: number) {
    onChange(lines.filter((_, j) => j !== i));
  }
  function onKey(e: KeyboardEvent, i: number) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (lines[i]!.text.trim()) addAfter(i);
    } else if (e.key === "Backspace" && !lines[i]!.text) {
      e.preventDefault();
      const before = lines[i - 1];
      remove(i);
      if (before) fields.current.get(before.key)?.focus();
    }
  }
  return (
    <>
      <ul className="qs-lines">
        {lines.map((l, i) => (
          <li key={l.key} data-guess={l.evidence.type === "guess" || undefined} data-testid={testid}>
            {mark && <span className="qs-line-mark">{mark(l)}</span>}
            <Grow
              value={l.text}
              label={`${one[0]!.toUpperCase()}${one.slice(1)}`}
              placeholder={placeholder}
              focus={focus === l.key}
              onChange={(text) => change(l.key, { text })}
              onKeyDown={(e) => onKey(e, i)}
              fieldRef={(el) => {
                if (el) fields.current.set(l.key, el);
                else fields.current.delete(l.key);
              }}
            />
            <End evidence={l.evidence} name={l.text || `this ${one}`} onKeep={() => change(l.key, {})} onRemove={() => remove(i)} />
          </li>
        ))}
      </ul>
      {lines.length < MAX_LINES && <Add label={`Add a ${one}`} onClick={() => addAfter(lines.length - 1)} />}
    </>
  );
}

/** The end of a line: where it came from or that it is a guess, and the button that removes it. */
function End({ evidence, name, onKeep, onRemove }: { evidence: EvidenceRef; name: string; onKeep: () => void; onRemove: () => void }) {
  const from = evidence.type === "source" || evidence.type === "client" ? evidence.label : undefined;
  return (
    <span className="qs-end">
      {evidence.type === "guess" && (
        <>
          <b>Guess</b>
          <button type="button" className="qs-link" onClick={onKeep} aria-label={`Keep: ${name}`}>
            Keep
          </button>
        </>
      )}
      {from && (
        <span className="qs-origin" title={from}>
          {from}
        </span>
      )}
      <button type="button" className="qs-x" onClick={onRemove} aria-label={`Remove: ${name}`} title="Remove">
        <Icon name="no" size={13} />
      </button>
    </span>
  );
}

/** Text that is edited where it stands. The box grows with the words, by way of a hidden copy of them. */
function Grow({
  value,
  label,
  placeholder,
  focus,
  strong,
  onChange,
  onKeyDown,
  fieldRef,
  maxLength = 300,
  testid,
}: {
  value: string;
  label?: string;
  placeholder: string;
  focus?: boolean;
  strong?: boolean;
  onChange: (v: string) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  fieldRef?: RefCallback<HTMLTextAreaElement>;
  maxLength?: number;
  testid?: string;
}) {
  return (
    <span className="qs-grow" data-copy={value || placeholder} data-strong={strong || undefined}>
      <textarea
        ref={fieldRef}
        rows={1}
        value={value}
        aria-label={label}
        placeholder={placeholder}
        autoFocus={focus}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          // These are single sentences: a line break has no meaning in them.
          if (e.key === "Enter") e.preventDefault();
        }}
        data-testid={testid}
      />
    </span>
  );
}
