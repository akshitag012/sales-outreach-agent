"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { WorkspaceView } from "@/lib/services/workspaces";
import { newWorkspaceAction, openWorkspaceAction } from "./start/actions";
import { Icon } from "./start/icons";
import { settle } from "./start/settle";

/** For admins: whose workspace is open, the way to the others, and a new one for a new client. */
export function WorkspaceSwitcher({
  ownEmail,
  client,
  workspaces,
}: {
  ownEmail: string;
  /** Set while a workspace that is not the admin's own is open. */
  client: WorkspaceView | null;
  workspaces: WorkspaceView[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    setAdding(false);
    setError(null);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // Another tab may have opened a different client. Coming back to this one shows the client that is open now.
  useEffect(() => {
    const back = () => {
      if (!document.hidden) router.refresh();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [router]);

  const go = (id: string | null) =>
    start(async () => {
      close();
      await openWorkspaceAction({ id });
    });

  const rows = client && !workspaces.some((w) => w.id === client.id) ? [client, ...workspaces] : workspaces;
  return (
    <div
      ref={box}
      className="hd-who"
      data-client={client ? "" : undefined}
      data-testid={client ? "acting-as" : undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        close();
        button.current?.focus();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) close();
      }}
    >
      <button ref={button} type="button" className="hd-pick" aria-expanded={open} aria-controls="workspaces" onClick={() => (open ? close() : setOpen(true))} data-testid="workspace">
        {client && <span className="hd-tag">Client</span>}
        <span className="hd-name">{client ? client.name : "My workspace"}</span>
        <Icon name="down" size={14} />
      </button>
      {client && (
        <button type="button" className="hd-back" onClick={() => go(null)} disabled={pending}>
          Back to my workspace
        </button>
      )}
      {open && (
        <div id="workspaces" className="hd-menu" data-testid="workspace-menu">
          <Row name="My workspace" note={ownEmail} now={!client} onClick={() => (client ? go(null) : close())} />
          <h2>Clients</h2>
          {rows.length === 0 && <p className="hd-none">Each client gets a workspace of their own, so their documents, list and leads never mix.</p>}
          <div className="hd-list">
            {rows.map((w) => (
              <Row key={w.id} name={w.name} note={w.email ?? "Set up by you, no sign in yet"} now={client?.id === w.id} onClick={() => (client?.id === w.id ? close() : go(w.id))} />
            ))}
          </div>
          {adding ? (
            <form
              className="hd-new"
              // Not a form action: React empties the fields after one, also when the answer is an error.
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                start(async () => {
                  setError(null);
                  const r = await settle(newWorkspaceAction({ company: String(fd.get("company") ?? ""), email: String(fd.get("email") ?? "") }), "The app could not be reached. Try again in a moment.");
                  setError(r.error);
                });
              }}
            >
              <label className="qs-field">
                <span>Company</span>
                <input name="company" required maxLength={120} autoFocus autoComplete="off" data-testid="new-client-company" />
              </label>
              <label className="qs-field">
                <span>Their email, if they will sign in too</span>
                <input name="email" type="email" autoComplete="off" placeholder="name@company.com" data-testid="new-client-email" />
              </label>
              {error && (
                <p className="qs-bad" role="alert">
                  {error}
                </p>
              )}
              <button className="qs-btn qs-go qs-sm" disabled={pending} data-testid="new-client-save">
                {pending ? "Opening" : "Create and open"}
              </button>
            </form>
          ) : (
            <button type="button" className="hd-add" onClick={() => setAdding(true)} data-testid="new-client">
              <Icon name="plus" size={13} />
              New client
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const Row = ({ name, note, now, onClick }: { name: string; note: string; now: boolean; onClick: () => void }) => (
  <button type="button" className="hd-row" aria-current={now || undefined} onClick={onClick}>
    <span>
      <b>{name}</b>
      <span>{note}</span>
    </span>
    {now && <Icon name="yes" size={14} />}
  </button>
);
