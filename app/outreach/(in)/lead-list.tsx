"use client";

import Link from "next/link";
import { Component, createRef, useState } from "react";
import { flushSync } from "react-dom";
import type { LeadList as ListKey } from "@/lib/services/user-view";
import { RELATION_LABELS } from "@/lib/types";
import { LeadDetail } from "./lead-detail";
import { DownIcon, KIND_NAMES, KindIcon, YesIcon } from "./lead-icons";
import { arrange, type Place } from "./lead-order";
import type { LeadProps, NextLead, Workspace } from "./lead-parts";

const LISTS: { key: ListKey; label: string; none: string }[] = [
  { key: "all", label: "All leads", none: "" },
  { key: "todo", label: "To do", none: "Nothing is waiting for you." },
  { key: "good", label: "Good fit", none: "Leads you mark as a good fit show up here." },
  { key: "bad", label: "Not a fit", none: "Leads you turn down show up here, and you can bring them back." },
  { key: "contacted", label: "Contacted", none: "Leads you have written to show up here." },
];

/** Empty places kept for leads the search has not found yet, so finding one moves nothing on the page. */
const PLACES_KEPT = 5;

/** Once the search is over its leads are ordinary ones for a page that opens now. A page that was open keeps them where it waited for them. */
const placed = (was: Place[], rows: LeadProps[], searching: boolean) =>
  arrange(was, rows.map((r) => ({ id: r.lead.id, first: r.lists.includes("todo") || r.state === "writing" || r.state === "next", fresh: r.fresh && (searching || was.length > 0) })));

/**
 * Every lead as one collapsed line. Any number can be open at once. A lead opened once stays on the page when it is
 * closed, only hidden, so an edit or a half written reason is still there when it is opened again.
 */
export function LeadList({
  rows,
  counts,
  searching,
  toFind,
  ...workspace
}: {
  rows: LeadProps[];
  counts: Record<ListKey, number>;
  searching: boolean;
  /** How many leads the running search still has to find. */
  toFind: number;
} & Workspace) {
  const [list, setList] = useState<ListKey>("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [places, setPlaces] = useState<Place[]>(() => placed([], rows, searching));
  // Each list the user picks is put in order afresh. `turn` tells a change the user asked for from one that just came in.
  const [turn, setTurn] = useState(0);
  const now = placed(places, rows, searching);
  if (now !== places) setPlaces(now);

  const byId = new Map(rows.map((r) => [r.lead.id, r]));
  const ordered = now.map((p) => ({ group: p.group, row: byId.get(p.id)! }));
  const show = (ids: string[]) => {
    setSeen((was) => new Set([...was, ...ids]));
    setOpen((was) => new Set([...was, ...ids]));
  };
  // An open lead stays on the page after a verdict moves it to another list, so its drafts do not vanish mid-read.
  const inList = rows.filter((r) => r.lists.includes(list)).length;
  const shown = (r: LeadProps) => r.lists.includes(list) || open.has(r.lead.id);
  const visible = ordered.map((o) => o.row).filter(shown);
  const allOpen = visible.length > 0 && visible.every((r) => open.has(r.lead.id));
  const hide = (id: string) => setOpen((was) => new Set([...was].filter((x) => x !== id)));
  const lineOf = (id: string) => document.getElementById(`line-${id}`);
  /** Closing from inside a long lead goes back to its line, or the next one if it left the list, so nobody loses their place. */
  const close = (id: string) => {
    const after = visible.slice(visible.findIndex((r) => r.lead.id === id) + 1).map((r) => r.lead.id);
    flushSync(() => hide(id));
    const line = [id, ...after].map(lineOf).find((el) => el?.offsetParent);
    line?.focus({ preventScroll: true });
    line?.scrollIntoView({ block: "nearest" });
  };
  /** The next lead that waits, below this one first and then from the top. */
  const nextAfter = (id: string): NextLead => {
    const at = ordered.findIndex((o) => o.row.lead.id === id);
    const next = [...ordered.slice(at + 1), ...ordered.slice(0, at)].map((o) => o.row).find((r) => r.act);
    if (!next) return null;
    return {
      company: next.lead.company,
      status: next.status,
      open: () => {
        flushSync(() => {
          hide(id);
          show([next.lead.id]);
        });
        const line = lineOf(next.lead.id);
        line?.focus({ preventScroll: true });
        line?.closest("article")?.scrollIntoView({ block: "start" });
      },
    };
  };

  // "New" tells today's leads from the earlier ones, so with only one of the two it would say nothing.
  const mixed = rows.some((r) => r.isNew) && rows.some((r) => !r.isNew);
  const rest = ordered.filter((o) => o.group === "rest" && shown(o.row)).length;
  const items: React.ReactNode[] = [];
  const add = (group: Place["group"]) => {
    for (const { row: r } of ordered.filter((o) => o.group === group)) {
      const id = r.lead.id;
      if (!shown(r) && !seen.has(id)) continue;
      items.push(
        <Row
          key={id}
          row={r}
          isNew={mixed && r.isNew}
          shown={shown(r)}
          open={open.has(id)}
          seen={seen.has(id)}
          onToggle={() => (open.has(id) ? hide(id) : show([id]))}
          onTurnedDown={() => close(id)}
          next={nextAfter(id)}
          workspace={workspace}
        />,
      );
    }
  };
  add("found");
  if (list === "all" || list === "todo") for (let i = 0; i < Math.min(toFind, PLACES_KEPT); i++) items.push(<EmptyPlace key={`place-${i}`} first={i === 0} />);
  add("first");
  if (rest > 0 && (rest < visible.length || toFind > 0)) {
    items.push(
      <p key="rest" className="divide pad" data-testid="nothing-to-do">
        Nothing to do now <span className="num">{rest}</span>
      </p>,
    );
  }
  add("rest");

  return (
    <section aria-label="Your leads" className="leads">
      <div className="lists pad" role="group" aria-label="Show">
        {LISTS.map((l) => (
          <button
            key={l.key}
            type="button"
            className="list"
            aria-pressed={list === l.key}
            onClick={() => {
              setList(l.key);
              setOpen(new Set());
              setPlaces(placed([], rows, searching));
              setTurn(turn + 1);
            }}
            data-testid={`list-${l.key}`}
          >
            {l.label} <span className="num">{counts[l.key]}</span>
          </button>
        ))}
        <button
          type="button"
          className="list list-open"
          disabled={!visible.length}
          onClick={() => (allOpen ? setOpen(new Set()) : show(visible.map((r) => r.lead.id)))}
          data-testid="open-all"
        >
          {allOpen ? "Close all" : "Open all"}
        </button>
      </div>
      {visible.length === 0 && counts[list] === 0 && toFind === 0 && (
        <p className="none pad" data-testid="list-empty">
          {LISTS.find((l) => l.key === list)!.none}
        </p>
      )}
      <KeepPlace turn={turn}>{items}</KeepPlace>
      {counts[list] > inList && (
        <p className="none pad" data-testid="older-leads">
          {counts[list] - inList} older {counts[list] - inList === 1 ? "lead is" : "leads are"} not shown. <Link href="/outreach?all=1">Show every lead</Link>
        </p>
      )}
    </section>
  );
}

type Mark = { el: Element; top: number };

/**
 * Keeps what the user is looking at where it is when something above it changes height: a new lead, a finished draft, the
 * search ending. That is the field they are in, else the lead under the cursor, else the first lead in the window.
 */
class KeepPlace extends Component<{ turn: number; children: React.ReactNode }> {
  box = createRef<HTMLDivElement>();
  at: { x: number; y: number } | null = null;

  getSnapshotBeforeUpdate(before: { turn: number }): Mark[] {
    const box = this.box.current;
    if (!box || before.turn !== this.props.turn) return [];
    const inView = (el: Element | null | undefined): el is Element => {
      if (!el || !box.contains(el)) return false;
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
    };
    const focused = document.activeElement;
    const under = this.at && document.elementFromPoint(this.at.x, this.at.y)?.closest("article");
    // At the very top of the page with nothing chosen, new things may push the rest down.
    const first = window.scrollY > 0 ? [...box.children].find(inView) : null;
    const marks = inView(focused) ? [focused, focused.closest("article")] : [under, first];
    return marks.filter(inView).map((el) => ({ el, top: el.getBoundingClientRect().top }));
  }

  componentDidUpdate(_props: unknown, _state: unknown, marks: Mark[]) {
    const mark = marks.find((m) => m.el.isConnected && m.el.getBoundingClientRect().height > 0);
    const by = mark ? mark.el.getBoundingClientRect().top - mark.top : 0;
    if (Math.abs(by) > 1) window.scrollBy({ top: by, behavior: "instant" });
  }

  render() {
    return (
      <div ref={this.box} className="rows" onPointerMove={(e) => (this.at = { x: e.clientX, y: e.clientY })} onPointerLeave={() => (this.at = null)}>
        {this.props.children}
      </div>
    );
  }
}

/** Where the next lead will come in. */
function EmptyPlace({ first }: { first: boolean }) {
  return (
    <div className="item line place" data-testid={first ? "next-place" : undefined} aria-hidden={!first}>
      <span className="kind" />
      <span className="co">{first ? <span className="busy">Looking for the next lead</span> : <i />}</span>
    </div>
  );
}

function Row({
  row,
  isNew,
  shown,
  open,
  seen,
  onToggle,
  onTurnedDown,
  next,
  workspace,
}: {
  row: LeadProps;
  isNew: boolean;
  shown: boolean;
  open: boolean;
  seen: boolean;
  onToggle: () => void;
  onTurnedDown: () => void;
  next: NextLead;
  workspace: Workspace;
}) {
  const { lead } = row;
  const down = lead.fitFeedback === "bad";
  const about = lead.companyProfile?.short;
  return (
    <article className={["item", open && "open", down && "down"].filter(Boolean).join(" ")} hidden={!shown} data-kind={lead.kind ?? "none"} data-testid="lead-card" data-company={lead.company}>
      <h2>
        <button
          type="button"
          id={`line-${lead.id}`}
          className="line"
          aria-expanded={open}
          aria-controls={seen ? `detail-${lead.id}` : undefined}
          onClick={onToggle}
          data-testid="lead-line"
        >
          <span className="kind" title={KIND_NAMES[lead.kind ?? "none"]}>
            <KindIcon kind={lead.kind} />
            <span className="said">{KIND_NAMES[lead.kind ?? "none"]}</span>
          </span>
          <span className="co">
            <span className="co-name">
              <b title={lead.company}>{lead.company}</b>
              {isNew && <span className="new">New</span>}
            </span>
            {about && (
              <span className="sub" title={about}>
                {about}
              </span>
            )}
          </span>
          <span className="news">
            <span className="news-top" title={lead.fact ?? lead.guess ?? undefined}>
              {!lead.fact && lead.guess && <span className="guess">Guess</span>}
              {lead.headline ?? lead.guess ?? "No recent news found"}
            </span>
            <Under lead={lead} hasClients={workspace.hasClients} />
          </span>
          <span className="person">
            {lead.stakeholderName && (
              <span className="person-name" title={lead.stakeholderName}>
                {lead.stakeholderName}
              </span>
            )}
            {lead.title && (
              <span className="sub" title={lead.title}>
                {lead.title}
              </span>
            )}
          </span>
          <Stand row={row} open={open} />
          <span className="sign">
            <DownIcon />
          </span>
        </button>
      </h2>
      {seen && (
        <div id={`detail-${lead.id}`} hidden={!open}>
          <LeadDetail {...row} {...workspace} next={next} onTurnedDown={onTurnedDown} />
        </div>
      )}
    </article>
  );
}

/** Below the news: when it was, and the client this company is like. How that client stands to the user is in the open lead. */
function Under({ lead: { match, looking, reasonOn }, hasClients }: { lead: LeadProps["lead"]; hasClients: boolean }) {
  const like = match?.client && match.strength !== "none" ? match : null;
  const comparing = !match && looking && hasClients;
  if (!reasonOn && !like && !comparing) return null;
  return (
    <span className="sub under">
      {reasonOn && (
        <>
          <span className="on">{reasonOn.short}</span>{" "}
        </>
      )}
      {like && (
        <span className="like" title={like.relation ? `${like.client}: ${RELATION_LABELS[like.relation]}` : like.client!} data-strength={like.strength} data-testid="like">
          {like.strength === "partial" ? "Partly like" : "Like"} <span className="like-name">{like.client}</span>
        </span>
      )}
      {comparing && <span className="busy">Comparing</span>}
    </span>
  );
}

/** What to do next, or where the lead stands, with the verdict below it. The day it came in shows once the lead is open. */
function Stand({ row, open }: { row: LeadProps; open: boolean }) {
  const { lead } = row;
  if (lead.fitFeedback === "bad") {
    return (
      <span className="stand">
        <b data-testid="verdict">Not a fit</b>
        {lead.fitNote && <small>{lead.fitNote}</small>}
      </span>
    );
  }
  return (
    <span className={row.act ? "stand act" : "stand"}>
      {row.status && (
        <b className={row.drafting && !row.act ? "busy" : undefined} data-testid="lead-status">
          {row.status}
        </b>
      )}
      {lead.fitFeedback === "good" ? (
        <small className="fits" data-testid="verdict">
          <YesIcon />
          Good fit
        </small>
      ) : (
        open && <small>{row.isNew ? "Added today" : `Added ${row.added}`}</small>
      )}
    </span>
  );
}
