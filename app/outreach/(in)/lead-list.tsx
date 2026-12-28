"use client";

import Link from "next/link";
import { useState } from "react";
import { flushSync } from "react-dom";
import { reasonOf } from "@/lib/claims";
import type { LeadList as ListKey } from "@/lib/services/user-view";
import { LeadDetail, type LeadProps, type Workspace } from "./lead-detail";

const LISTS: { key: ListKey; label: string; none: string }[] = [
  { key: "all", label: "All leads", none: "" },
  { key: "todo", label: "To do", none: "Nothing is waiting for you." },
  { key: "good", label: "Good fit", none: "Leads you mark as a good fit show up here." },
  { key: "bad", label: "Not a fit", none: "Leads you turn down show up here, and you can bring them back." },
  { key: "contacted", label: "Contacted", none: "Leads you have written to show up here." },
];

/**
 * Every lead as one collapsed line. Any number can be open at once. A lead opened once stays on the page when it is
 * closed, only hidden, so an edit or a half written reason is still there when it is opened again.
 */
export function LeadList({ rows, counts, ...workspace }: { rows: LeadProps[]; counts: Record<ListKey, number> } & Workspace) {
  const [list, setList] = useState<ListKey>("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const show = (ids: string[]) => {
    setSeen((was) => new Set([...was, ...ids]));
    setOpen((was) => new Set([...was, ...ids]));
  };
  // An open lead stays on the page after a verdict moves it to another list, so its drafts do not vanish mid-read.
  const inList = rows.filter((r) => r.lists.includes(list)).length;
  const shown = (r: LeadProps) => r.lists.includes(list) || open.has(r.lead.id);
  const visible = rows.filter(shown);
  const allOpen = visible.length > 0 && visible.every((r) => open.has(r.lead.id));
  const hide = (id: string) => setOpen((was) => new Set([...was].filter((x) => x !== id)));
  /** Closing from inside a long lead goes back to its line, or the next one if it left the list, so nobody loses their place. */
  const close = (id: string) => {
    const after = visible.slice(visible.findIndex((r) => r.lead.id === id) + 1).map((r) => r.lead.id);
    flushSync(() => hide(id));
    const line = [id, ...after].map((x) => document.getElementById(`line-${x}`)).find((el) => el?.offsetParent);
    line?.focus({ preventScroll: true });
    line?.scrollIntoView({ block: "nearest" });
  };

  return (
    <section aria-label="Your leads">
      <div className="lists" role="group" aria-label="Show">
        {LISTS.map((l) => (
          <button
            key={l.key}
            type="button"
            className="list"
            aria-pressed={list === l.key}
            onClick={() => {
              setList(l.key);
              setOpen(new Set());
            }}
            data-testid={`list-${l.key}`}
          >
            <span className="list-num">{counts[l.key]}</span>
            <span className="list-label">{l.label}</span>
          </button>
        ))}
      </div>
      <div className="listbar pad">
        <span className="mono-sm muted">Newest first</span>
        <button
          type="button"
          className="linkbtn mono-sm"
          disabled={!visible.length}
          onClick={() => (allOpen ? setOpen(new Set()) : show(visible.map((r) => r.lead.id)))}
          data-testid="open-all"
        >
          {allOpen ? "Close all" : "Open all"}
        </button>
      </div>
      {visible.length === 0 && counts[list] === 0 && (
        <p className="body pad rule" style={{ paddingTop: 40, paddingBottom: 40 }} data-testid="list-empty">
          {LISTS.find((l) => l.key === list)!.none}
        </p>
      )}
      {rows.map(
        (r) =>
          (shown(r) || seen.has(r.lead.id)) && (
            <Row
              key={r.lead.id}
              row={r}
              shown={shown(r)}
              open={open.has(r.lead.id)}
              seen={seen.has(r.lead.id)}
              onToggle={() => (open.has(r.lead.id) ? hide(r.lead.id) : show([r.lead.id]))}
              onTurnedDown={() => close(r.lead.id)}
              workspace={workspace}
            />
          ),
      )}
      {counts[list] > inList && (
        <p className="body pad rule" style={{ paddingTop: 24, paddingBottom: 24 }} data-testid="older-leads">
          {counts[list] - inList} older {counts[list] - inList === 1 ? "lead is" : "leads are"} not shown. <Link href="/outreach?all=1">Show every lead</Link>
        </p>
      )}
    </section>
  );
}

function Row({
  row,
  shown,
  open,
  seen,
  onToggle,
  onTurnedDown,
  workspace,
}: {
  row: LeadProps;
  shown: boolean;
  open: boolean;
  seen: boolean;
  onToggle: () => void;
  onTurnedDown: () => void;
  workspace: Workspace;
}) {
  const { lead } = row;
  const { fact, guess } = reasonOf(lead);
  return (
    <article className="item" hidden={!shown} data-testid="lead-card" data-company={lead.company}>
      <h2>
        <button
          type="button"
          id={`line-${lead.id}`}
          className="line pad"
          aria-expanded={open}
          aria-controls={seen ? `detail-${lead.id}` : undefined}
          onClick={onToggle}
          data-testid="lead-line"
        >
          <span className="line-who">
            <span className="line-company">{lead.company}</span>
            {lead.stakeholderName && (
              <span className="line-person">
                {lead.stakeholderName}
                {lead.title ? `, ${lead.title}` : ""}
              </span>
            )}
          </span>
          <span className="line-why">
            {!fact && guess && <span className="guess mono-sm">Guess</span>}
            {fact ?? guess}
          </span>
          <span className="line-state mono-sm">
            {lead.fitFeedback && (
              <span className={lead.fitFeedback === "good" ? "tag good" : "tag"} data-testid="verdict">
                {lead.fitFeedback === "good" ? "Good fit" : "Not a fit"}
              </span>
            )}
            {row.status && <span data-testid="lead-status">{row.status}</span>}
            <span className={row.isNew ? "blue" : "muted"}>{row.isNew ? "New today" : `Added ${row.added}`}</span>
          </span>
          <span className="line-sign" aria-hidden="true">
            {open ? "\u2212" : "+"}
          </span>
        </button>
      </h2>
      {seen && (
        <div id={`detail-${lead.id}`} hidden={!open}>
          <LeadDetail {...row} {...workspace} onTurnedDown={onTurnedDown} />
        </div>
      )}
    </article>
  );
}
