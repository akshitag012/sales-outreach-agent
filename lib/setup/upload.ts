/** Browser side of adding a file in the quick setup. */
import { addTextDocumentAction } from "@/app/outreach/(in)/start/actions";
import { PART_BYTES } from "./limits";
import { FileProblem, readFile } from "./read-file";

export const ACCEPT = ".pdf,.docx,.docm,.pptx,.pptm,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.markdown";
/** `again`: the same file may well arrive on a second try. */
export type Uploaded = { error?: undefined; id: string } | { error: string; again?: boolean };

const ROUTE = "/api/setup/documents";
const TRIES = 3;
const FAILED = (name: string) => `${name} was not added, because the connection failed. Check it and add the file again.`;

/** The connection dropped, or the server had a fault. The file itself is fine. */
class NotSent extends FileProblem {}

/**
 * Office and text files are opened in the browser and only their words are sent. A PDF is sent in parts. `workspace` is
 * the one the page shows, so a file never lands in another client that was opened since.
 */
export async function uploadFile(file: File, workspace: string, onProgress?: (share: number) => void): Promise<Uploaded> {
  try {
    const read = await readFile(file);
    if (read.kind === "pdf") return await sendPdf(file, workspace, onProgress);
    onProgress?.(0.5);
    const res = await addTextDocumentAction({ workspace, name: file.name, kind: read.kind, sizeBytes: file.size, text: read.text });
    onProgress?.(1);
    return res;
  } catch (e) {
    if (!(e instanceof FileProblem)) console.error("Adding a file failed", e);
    return e instanceof FileProblem && !(e instanceof NotSent) ? { error: e.message } : { error: FAILED(file.name), again: true };
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends one part, again after a dropped connection. The server knows a part it already has. */
async function sendPart(part: Blob, headers: Record<string, string>, name: string): Promise<{ received: number }> {
  for (let i = 1; ; i++) {
    const res = await fetch(ROUTE, { method: "POST", headers: { "Content-Type": "application/octet-stream", ...headers }, body: part }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { received?: number; error?: string } | null;
    if (res?.ok && typeof body?.received === "number") return { received: body.received };
    if (res && res.status < 500) throw new FileProblem(body?.error ?? FAILED(name));
    if (i === TRIES) throw new NotSent(FAILED(name));
    await pause(1000 * i);
  }
}

async function sendPdf(file: File, workspace: string, onProgress?: (share: number) => void): Promise<Uploaded> {
  // Made here, so a first part sent twice is not added twice.
  const id = crypto.randomUUID();
  const headers = { "X-Workspace-Id": workspace, "X-Document-Id": id, "X-File-Name": encodeURIComponent([...file.name].slice(0, 200).join("")), "X-File-Size": String(file.size) };
  try {
    for (let at = 0; at < file.size; ) {
      const { received } = await sendPart(file.slice(at, at + PART_BYTES), { ...headers, "X-Part-Offset": String(at) }, file.name);
      if (received <= at) throw new NotSent(FAILED(file.name));
      at = received;
      onProgress?.(at / file.size);
    }
    return { id };
  } catch (e) {
    await fetch(ROUTE, { method: "DELETE", headers: { "X-Workspace-Id": workspace, "X-Document-Id": id }, keepalive: true }).catch(() => null);
    throw e;
  }
}
