"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DocumentView } from "@/lib/services/quick-setup";
import { ACCEPT, uploadFile } from "@/lib/setup/upload";
import type { DocumentKind } from "@/lib/types";
import { removeDocumentAction } from "./actions";
import { settleOrLeave } from "./settle";

/** A file on its way from this browser. Once the server lists it, the server's row takes over. */
export type Sending = {
  key: string;
  file: File;
  /** Null for a file the app cannot read. */
  kind: DocumentKind | null;
  share: number;
  error: string | null;
  /** False when sending the same file again cannot help. */
  again: boolean;
  id: string | null;
};

const KINDS: Record<string, DocumentKind> = { pdf: "pdf", docx: "word", pptx: "slides", xlsx: "sheet", csv: "sheet", txt: "text", md: "text" };
const ending = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

let made = 0;

export function useUploads(documents: DocumentView[]) {
  const router = useRouter();
  const [local, setLocal] = useState<Sending[]>([]);
  const [removing, setRemoving] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const patch = (key: string, p: Partial<Sending>) => setLocal((l) => l.map((u) => (u.key === key ? { ...u, ...p } : u)));

  async function send(u: Sending) {
    const r = await settleOrLeave(
      uploadFile(u.file, (share) => patch(u.key, { share })),
      "The file did not arrive. Check your connection and try again.",
    );
    if (!r) return;
    if (r.error !== undefined) patch(u.key, { error: r.error });
    else {
      patch(u.key, { id: r.id, share: 1 });
      router.refresh();
    }
  }

  function add(files: Iterable<File>) {
    const next = [...files].map((file): Sending => {
      const kind = ACCEPT.split(",").includes(`.${ending(file.name)}`) ? (KINDS[ending(file.name)] ?? null) : null;
      const error = !kind ? "This kind of file cannot be read. Save it as a PDF and add that." : file.size === 0 ? "This file is empty." : null;
      return { key: `f${++made}`, file, kind, share: 0, error, again: !error, id: null };
    });
    setProblem(null);
    setLocal((l) => [...l, ...next]);
    for (const u of next) if (!u.error) void send(u);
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
    const r = await settleOrLeave(removeDocumentAction({ id }), "The file was not removed. Check your connection and try again.");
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
    usable: documents.filter((d) => d.status !== "failed" && d.status !== "uploading" && !removing.includes(d.id)).length,
    add,
    retry,
    remove,
    drop: (key: string) => setLocal((l) => l.filter((u) => u.key !== key)),
  };
}
export type Uploads = ReturnType<typeof useUploads>;
