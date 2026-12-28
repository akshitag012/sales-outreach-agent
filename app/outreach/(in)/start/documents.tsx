"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ACCEPT } from "@/lib/setup/upload";
import type { DocumentKind } from "@/lib/types";
import { CompanyTags, foundLine } from "./found";
import { Icon } from "./icons";
import type { Uploads } from "./use-uploads";

export const KIND_TAG: Record<DocumentKind, string> = { pdf: "PDF", word: "DOC", slides: "PPT", sheet: "XLS", text: "TXT" };
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

/** Way 1: files. They can be dropped anywhere on the page, and each one is read as soon as it is here. */
export function Documents({ uploads }: { uploads: Uploads }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const drop = useEffectEvent((files: FileList) => uploads.add(files));

  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    // Without this the browser would open the file and leave the page.
    const allow = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const dropped = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      drop(e.dataTransfer!.files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", allow);
    window.addEventListener("drop", dropped);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", allow);
      window.removeEventListener("drop", dropped);
    };
  }, []);

  const any = uploads.listed.length + uploads.local.length > 0;
  return (
    <section className="qs-way" data-source="documents" aria-labelledby="way-documents">
      <header className="qs-way-head">
        <span className="qs-tile">
          <Icon name="page" />
        </span>
        <div>
          <h3 id="way-documents">Documents</h3>
          <p>Proposals, a client list, an ideal customer document.</p>
        </div>
      </header>
      <div className="qs-way-in">
        <button type="button" className="qs-drop" data-over={over || undefined} data-small={any || undefined} onClick={() => input.current?.click()} data-testid="drop">
          {!any && <Sheets />}
          <span className="qs-drop-text">
            <strong>{over ? "Drop them here" : any ? "Drop more files here" : "Drop files here"}</strong>
            <span>PDF, Word, PowerPoint, Excel or text</span>
          </span>
          <span className="qs-btn qs-outline qs-sm">Choose files</span>
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="said"
          tabIndex={-1}
          aria-label="Add documents"
          onChange={(e) => {
            if (e.target.files?.length) uploads.add(e.target.files);
            // Choosing the same file again after removing it must still count as a change.
            e.target.value = "";
          }}
          data-testid="doc-input"
        />
        {uploads.problem && (
          <p className="qs-bad qs-files-bad" role="alert">
            {uploads.problem}
          </p>
        )}
        <ul className="qs-files" aria-label="Files added">
          {uploads.listed.map((d) => {
            const gone = uploads.removing.includes(d.id);
            const busy = d.status === "ready" || d.status === "reading";
            const bad = d.status === "failed" ? (d.error ?? "This file could not be read.") : d.status === "uploading" ? "It did not arrive in full. Remove it and add it again." : null;
            return (
              <li key={d.id} data-bad={!!bad || undefined} data-gone={gone || undefined} data-testid="doc-row">
                <FileMark kind={d.kind} busy={busy} />
                <div className="qs-file">
                  <span className="qs-file-name" title={d.name}>
                    {d.name}
                  </span>
                  <span className={bad ? "qs-bad" : "qs-file-state"} role="status">
                    {gone ? "Removing" : (bad ?? (busy ? "Reading" : foundLine(d)))}
                  </span>
                  {d.status === "read" && d.found && <CompanyTags companies={d.found.companies} most={4} />}
                </div>
                <button type="button" className="qs-x" onClick={() => void uploads.remove(d.id)} disabled={gone} aria-label={`Remove ${d.name}`}>
                  <Icon name="no" size={14} />
                </button>
              </li>
            );
          })}
          {uploads.local.map((u) => (
            <li key={u.key} data-bad={!!u.error || undefined} data-testid="doc-row">
              <FileMark kind={u.kind} />
              <div className="qs-file">
                <span className="qs-file-name" title={u.file.name}>
                  {u.file.name}
                </span>
                {u.error ? (
                  <span className="qs-bad" role="alert">
                    {u.error}
                  </span>
                ) : (
                  <>
                    <span className="qs-file-state">{u.id ? "Reading" : `Sending, ${Math.round(u.share * 100)}%`}</span>
                    <progress max={1} value={u.share} aria-label={`Sending ${u.file.name}`} />
                  </>
                )}
              </div>
              {u.error && (
                <>
                  {u.again && (
                    <button type="button" className="qs-link" onClick={() => uploads.retry(u)}>
                      Try again
                    </button>
                  )}
                  <button type="button" className="qs-x" onClick={() => uploads.drop(u.key)} aria-label={`Remove ${u.file.name}`}>
                    <Icon name="no" size={14} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function FileMark({ kind, busy }: { kind: DocumentKind | null; busy?: boolean }) {
  return (
    <span className="qs-mark" data-busy={busy || undefined} aria-hidden="true">
      {kind ? KIND_TAG[kind] : "?"}
    </span>
  );
}

/** Three sheets, for the empty drop area. */
function Sheets() {
  return (
    <span className="qs-sheets" aria-hidden="true">
      <i>XLS</i>
      <i>PDF</i>
      <i>DOC</i>
    </span>
  );
}
