"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DocumentView } from "@/lib/services/quick-setup";
import { uploadFile } from "@/lib/setup/upload";
import type { DocumentKind } from "@/lib/types";
import { removeDocumentAction } from "./actions";
import { settleOrLeave } from "./settle";

/** A file on its way from this browser. Once the server lists it, the server's row takes over. */
export type Sending = {
  key: string;
  file: File;
  /** Null when the ending of its name says nothing. */
  kind: DocumentKind | null;
  share: number;
  error: string | null;
  /** False when sending the same file again cannot help. */
  again: boolean;
  id: string | null;
};

/** For the icon only. Whether a file can be read is decided by looking inside it. */
const KINDS: Record<string, DocumentKind> = { pdf: "pdf", docx: "word", docm: "word", pptx: "slides", pptm: "slides", xlsx: "sheet", xlsm: "sheet", csv: "sheet", tsv: "sheet", txt: "text", md: "text", markdown: "text" };
const ending = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

let made = 0;

export function useUploads(documents: DocumentView[], workspace: string) {
  const router = useRouter();
  const [local, setLocal] = useState<Sending[]>([]);
  const [removing, setRemoving] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const patch = (key: string, p: Partial<Sending>) => setLocal((l) => l.map((u) => (u.key === key ? { ...u, ...p } : u)));

  async function send(u: Sending) {
    const r = await settleOrLeave(
      uploadFile(u.file, workspace, (share) => patch(u.key, { share })),
      "The file did not arrive. Check your connection and try again.",
    );
    if (!r) return;
    if (r.error !== undefined) patch(u.key, { error: r.error, again: "again" in r ? !!r.again : true });
    else {
      patch(u.key, { id: r.id, share: 1 });
      router.refresh();
    }
  }

  function add(files: Iterable<File>) {
    const next = [...files].map((file): Sending => ({ key: `f${++made}`, file, kind: KINDS[ending(file.name)] ?? null, share: 0, error: null, again: true, id: null }));
    setProblem(null);
    setLocal((l) => [...l, ...next]);
    for (const u of next) void send(u);
  }

  function retry(u: Sending) {
    const again = { ...u, error: null, share: 0 };
    patch(u.key, again);
    void send(again);
  }

  async function remove(id: string) {
    setProblem(null);
    setRemoving((l) => [...l, id]);
    setLocal((l) => l.filter((u) => u.id !== id));
    const r = await settleOrLeave(removeDocumentAction({ workspace, id }), "The file was not removed. Check your connection and try again.");
    setRemoving((l) => l.filter((x) => x !== id));
    if (r && r.error !== undefined) setProblem(r.error);
  }

  const onWay = local.filter((u) => !u.id && !u.error);
  // A PDF sent in parts is listed by the server before it is complete. This browser's own row shows it better.
  const arriving = new Set(onWay.map((u) => u.file.name));
  const listed = documents.filter((d) => !(d.status === "uploading" && arriving.has(d.name)));
  return {
    listed,
    local: local.filter((u) => !(u.id && documents.some((d) => d.id === u.id))),
    removing,
    problem,
    sending: onWay.length,
    /** Files the build can use. */
    usable: documents.filter((d) => (d.status !== "failed" || d.again) && d.status !== "uploading" && !removing.includes(d.id)).length,
    add,
    retry,
    remove,
    drop: (key: string) => setLocal((l) => l.filter((u) => u.key !== key)),
  };
}
export type Uploads = ReturnType<typeof useUploads>;
