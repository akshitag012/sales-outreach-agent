"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { OUTREACH_START } from "@/lib/roles";
import type { ClientView } from "@/lib/services/clients";
import type { DocumentView } from "@/lib/services/quick-setup";
import { CLIENT_RELATIONS, RELATION_LABELS, type ClientEvidence, type ClientRelation } from "@/lib/types";
import { addClientAction, removeClientAction, updateClientAction } from "../start/actions";
import { Icon, RelationIcon } from "../start/icons";
import { settle, settleOrLeave } from "../start/settle";

export const GROUPS: Record<ClientRelation, { title: string; none: string }> = {
  current: { title: "Working with now", none: "No current clients yet." },
  talking: { title: "In talks", none: "No one in talks yet." },
  past: { title: "Worked with before", none: "No past clients yet." },
  example: { title: "Examples", none: "No examples yet. Add a company you would like as a client." },
};
const WORK_LABEL: Record<ClientRelation, string> = { current: "What you do", talking: "In talks about", past: "What you did", example: "Why it fits" };
const mayName = (r: ClientRelation) => r === "current" || r === "past";
const UNREACHED = "Not saved. Check your connection and try again.";
const SAVE_AFTER_MS = 600;

type Doc = Pick<DocumentView, "id" | "name">;

/** The companies the leads are compared with, grouped by how they stand to the user. Every change saves at once. */
export function ClientList({ workspace, clients, documents, onChanged }: { workspace: string; clients: ClientView[]; documents: Doc[]; onChanged: () => void }) {
  const [open, setOpen] = useState<{ id: string; /** The group it was opened in. It moves when it is closed. */ under: ClientRelation } | null>(null);
  const [adding, setAdding] = useState<ClientRelation | null>(null);
  const [gone, setGone] = useState<ClientView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  function remove(c: ClientView) {
    setGone(c);
    setOpen(null);
    setError(null);
    start(async () => {
      const r = await settle(removeClientAction({ workspace, id: c.id }), UNREACHED);
      if (r.error !== undefined) {
        setGone(null);
        setError(r.error);
      } else onChanged();
    });
  }
  function undo(c: ClientView) {
    start(async () => {
      const r = await settle(addClientAction({ workspace, company: c.company, domain: c.domain, relation: c.relation, about: c.about, work: c.work, nameable: c.nameable }), UNREACHED);
      if (r.error !== undefined) setError(r.error);
      setGone(null);
    });
  }

  /** The row takes its place in its group, and the keyboard goes there with it. */
  function closeEditor(id: string) {
    setOpen(null);
    requestAnimationFrame(() => document.getElementById(`client-${id}`)?.focus());
  }

  const shown = clients.filter((c) => c.id !== gone?.id);
  return (
    <section className="qs-half" aria-labelledby="the-list">
      <header className="qs-half-head">
        <h2 id="the-list">The client list</h2>
        <Link href={OUTREACH_START} data-testid="add-more">
          Add more documents or notes
        </Link>
        <p>
          {clients.length
            ? "Leads are companies like these, and each lead says which one it is like."
            : "No companies were found in what you added. Add the ones you know, so each lead can say which one it is like."}
        </p>
      </header>
      {error && (
        <p className="qs-stopped" role="alert">
          <Icon name="no" size={14} />
          {error}
        </p>
      )}
      {CLIENT_RELATIONS.map((relation) => {
        const rows = shown.filter((c) => (open?.id === c.id ? open.under : c.relation) === relation);
        return (
          <section key={relation} id={`list-${relation}`} className="qs-group" data-relation={relation} data-none={!rows.length || undefined} aria-labelledby={`h-${relation}`} data-testid={`group-${relation}`}>
            <h3 id={`h-${relation}`} className="qs-group-kind">
              <RelationIcon relation={relation} />
              <span>{GROUPS[relation].title}</span>
            </h3>
            <div className="qs-rows">
              <ul>
                {rows.map((c) =>
                  open?.id === c.id ? (
                    <ClientEditor workspace={workspace} key={c.id} client={c} onClose={() => closeEditor(c.id)} onRemove={() => remove(c)} onSaved={onChanged} />
                  ) : (
                    <ClientRow key={c.id} client={c} documents={documents} onOpen={() => setOpen({ id: c.id, under: c.relation })} onRemove={() => remove(c)} />
                  ),
                )}
              </ul>
              {gone?.relation === relation && (
                <p className="qs-undo" role="status">
                  {gone.company} is off the list.{" "}
                  <button type="button" className="qs-link" onClick={() => undo(gone)}>
                    Put it back
                  </button>
                </p>
              )}
              {!rows.length && adding !== relation && gone?.relation !== relation && <p className="qs-none">{GROUPS[relation].none}</p>}
              {adding === relation ? (
                <AddClient workspace={workspace} relation={relation} onDone={() => setAdding(null)} onSaved={onChanged} />
              ) : (
                <button type="button" className="qs-add" onClick={() => setAdding(relation)} data-testid={`add-${relation}`}>
                  <Icon name="plus" size={12} />
                  Add a company<span className="said"> to {GROUPS[relation].title.toLowerCase()}</span>
                </button>
              )}
            </div>
          </section>
        );
      })}
    </section>
  );
}

const EMAIL_FROM: Partial<Record<ClientEvidence, string>> = {
  proposal: "From a proposal in your email",
  invoice: "From an invoice in your email",
  signed_document: "From a signed document in your email",
  repeat_meetings: "From repeated meetings in your calendar",
  other: "From your email",
};

/** Where a row came from, as short as it can be said, and the way it was added. */
function sourceOf(c: ClientView, documents: Doc[]): { label: string; source: "documents" | "notes" | "website" | "email" | null } {
  const { type, ref } = c.evidence;
  if (type === "document") return { label: `From ${documents.find((d) => d.id === ref)?.name ?? "a document you removed"}`, source: "documents" };
  if (type === "notes") return { label: "From your notes", source: "notes" };
  if (type === "website") return { label: "From the website", source: "website" };
  if (type === "user") return { label: "Added by you", source: null };
  if (type === "suggested") return { label: "Our suggestion, not a client", source: null };
  return { label: EMAIL_FROM[type] ?? "From your email", source: "email" };
}
const SOURCE_ICON = { documents: "page", notes: "pen", website: "globe", email: "mail" } as const;

function ClientRow({ client: c, documents, onOpen, onRemove }: { client: ClientView; documents: Doc[]; onOpen: () => void; onRemove: () => void }) {
  const [quote, setQuote] = useState(false);
  const { label, source } = sourceOf(c, documents);
  const link = c.evidence.url && /^https:\/\//.test(c.evidence.url) ? c.evidence.url : null;
  return (
    <li className="qs-client" data-suggested={c.evidence.type === "suggested" || undefined} data-testid="client" data-company={c.company}>
      <div className="qs-client-text">
        <button type="button" id={`client-${c.id}`} className="qs-client-main" onClick={onOpen} aria-label={`Edit ${c.company}`}>
          <span className="qs-client-name">
            <b>{c.company}</b>
            {c.about && <span>{c.about}</span>}
          </span>
          {c.work && <span className="qs-client-work">{c.work}</span>}
        </button>
        <div className="qs-client-src" data-source={source ?? undefined}>
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer" title={c.evidence.note ?? undefined}>
              {source && <Icon name={SOURCE_ICON[source]} size={13} />}
              <span>{label}</span>
              <Icon name="out" size={12} />
            </a>
          ) : c.evidence.note ? (
            <button type="button" aria-expanded={quote} onClick={() => setQuote(!quote)}>
              {source && <Icon name={SOURCE_ICON[source]} size={13} />}
              <span>{label}</span>
              <Icon name="down" size={12} />
            </button>
          ) : (
            <span>
              {source && <Icon name={SOURCE_ICON[source]} size={13} />}
              <span>{label}</span>
            </span>
          )}
          {c.nameable && mayName(c.relation) && (
            <span title="Drafts may say you work with them">
              <Icon name="yes" size={12} />
              <span>OK to name in messages</span>
            </span>
          )}
        </div>
        {quote && <blockquote className="qs-quote">{c.evidence.note}</blockquote>}
      </div>
      <button type="button" className="qs-x" onClick={onOpen} aria-hidden="true" tabIndex={-1} title="Edit">
        <Icon name="pen" size={14} />
      </button>
      <button type="button" className="qs-x" onClick={onRemove} aria-label={`Remove ${c.company}`} title="Remove">
        <Icon name="no" size={14} />
      </button>
    </li>
  );
}

function ClientEditor({ workspace, client, onClose, onRemove, onSaved }: { workspace: string; client: ClientView; onClose: () => void; onRemove: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ company: client.company, relation: client.relation, about: client.about ?? "", work: client.work ?? "", nameable: client.nameable });
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const latest = useRef(v);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const name = useRef<HTMLInputElement>(null);

  async function save() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const sent = latest.current;
    if (!sent.company.trim()) {
      setStatus({ ok: false, text: "Write the company's name" });
      return false;
    }
    setStatus({ ok: true, text: "Saving" });
    const r = await settleOrLeave(updateClientAction({ workspace, id: client.id, domain: client.domain, ...sent }), UNREACHED);
    if (!r) return true;
    if (r.error === undefined) onSaved();
    if (latest.current === sent) setStatus(r.error !== undefined ? { ok: false, text: r.error } : { ok: true, text: "Saved" });
    return r.error === undefined;
  }
  function change(p: Partial<typeof v>, now = false) {
    latest.current = { ...latest.current, ...p };
    setV(latest.current);
    if (timer.current) clearTimeout(timer.current);
    if (now) void save();
    else timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  }
  async function close() {
    if (timer.current && !(await save())) return;
    onClose();
  }

  useEffect(() => name.current?.focus(), []);

  return (
    <li
      className="qs-edit"
      data-relation={v.relation}
      onKeyDown={(e) => {
        if (e.key === "Escape") void close();
      }}
      data-testid="client-editor"
    >
      <fieldset className="qs-pick">
        <legend className="said">How {v.company || "this company"} stands to you</legend>
        {CLIENT_RELATIONS.map((r) => (
          <label key={r} data-relation={r} data-testid={`relation-${r}`}>
            <input type="radio" className="said" name={`relation-${client.id}`} checked={v.relation === r} onChange={() => change({ relation: r }, true)} />
            {RELATION_LABELS[r]}
          </label>
        ))}
      </fieldset>
      <label className="qs-field">
        <span>Company</span>
        <input ref={name} value={v.company} onChange={(e) => change({ company: e.target.value })} maxLength={120} data-testid="edit-company" />
      </label>
      <label className="qs-field">
        <span>What it is</span>
        <input value={v.about} onChange={(e) => change({ about: e.target.value })} maxLength={120} placeholder="Restaurant chain with 40 outlets" data-testid="edit-about" />
      </label>
      <label className="qs-field">
        <span>{WORK_LABEL[v.relation]}</span>
        <input value={v.work} onChange={(e) => change({ work: e.target.value })} maxLength={300} data-testid="edit-work" />
      </label>
      {mayName(v.relation) && (
        <label className="qs-tick">
          <input type="checkbox" checked={v.nameable} onChange={(e) => change({ nameable: e.target.checked }, true)} data-testid="nameable" />
          <span>
            <strong>OK to name in messages.</strong> When this is off, drafts describe them without the name.
          </span>
        </label>
      )}
      <div className="qs-edit-end">
        <button type="button" className="qs-btn qs-outline qs-sm" onClick={() => void close()} data-testid="edit-done">
          Done
        </button>
        <span className={status && !status.ok ? "qs-bad" : "qs-saved"} role="status">
          {status?.text}
        </span>
        <button type="button" className="qs-link qs-push" onClick={onRemove}>
          Remove from the list
        </button>
      </div>
    </li>
  );
}

function AddClient({ workspace, relation, onDone, onSaved }: { workspace: string; relation: ClientRelation; onDone: () => void; onSaved: () => void }) {
  const [company, setCompany] = useState("");
  const [about, setAbout] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => name.current?.focus(), []);

  function add(e: FormEvent) {
    e.preventDefault();
    if (!company.trim()) return onDone();
    start(async () => {
      const r = await settle(addClientAction({ workspace, company, about, domain: null, work: null, relation }), UNREACHED);
      if (r.error !== undefined) return setError(r.error);
      setCompany("");
      setAbout("");
      setError(null);
      onSaved();
      // Ready for the next one: a list is often typed in one go.
      name.current?.focus();
    });
  }
  return (
    <form
      className="qs-newrow"
      onSubmit={add}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
    >
      <input ref={name} value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Company" placeholder="Company" maxLength={120} data-testid="add-company" />
      <input value={about} onChange={(e) => setAbout(e.target.value)} aria-label="What it is, optional" placeholder="What it is (optional)" maxLength={120} data-testid="add-about" />
      <button className="qs-btn qs-outline qs-sm" disabled={pending} data-testid="add-save">
        {pending ? "Adding" : "Add"}
      </button>
      <button type="button" className="qs-x" onClick={onDone} aria-label="Close">
        <Icon name="no" size={14} />
      </button>
      {error && (
        <p className="qs-bad" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
