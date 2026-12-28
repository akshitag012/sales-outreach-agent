/** Server side of adding a PDF in the quick setup: it arrives in parts, which are put together in setup_documents. */
import { and, eq, lt, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { setupDocuments } from "@/db/schema";
import { roomForOneMore } from "@/lib/services/quick-setup";
import { MAX_FILE_BYTES, notPdf, tooBig } from "@/lib/setup/limits";

/** An upload whose browser tab was closed is removed after this long. */
const STALE_MINUTES = 30;

export class UploadError extends Error {
  constructor(
    message: string,
    public status: 400 | 404 | 409 | 413 | 422,
  ) {
    super(message);
  }
}

export type PdfPart = { id: string; name: string; /** Of the whole file. */ size: number; offset: number; bytes: Uint8Array };

const GONE = "This upload is no longer open. Add the file again.";

/**
 * Adds one part. Parts must come in order; one that was sent twice, because the first reply was lost, is not added
 * again. `finished` is true for the call that completes the file, so it is queued for reading once.
 */
export async function addPdfPart(db: Db, userId: string, p: PdfPart): Promise<{ received: number; finished: boolean }> {
  const name = p.name.trim().slice(0, 200) || "Document.pdf";
  const end = p.offset + p.bytes.length;
  if (!/^[0-9a-f-]{36}$/i.test(p.id) || !Number.isInteger(p.size) || !Number.isInteger(p.offset) || p.offset < 0) throw new UploadError(GONE, 400);
  if (p.size > MAX_FILE_BYTES) throw new UploadError(tooBig(name, p.size), 413);
  if (!p.bytes.length || end > p.size) throw new UploadError(`${name} changed while it was being added. Add it again.`, 400);

  const status = end === p.size ? ("ready" as const) : ("uploading" as const);
  const mine = and(eq(setupDocuments.userId, userId), eq(setupDocuments.id, p.id));
  const length = sql<number>`coalesce(octet_length(${setupDocuments.data}), 0)::int`;
  if (p.offset === 0) {
    // Some programs put a few bytes before the signature, and readers accept that.
    if (!Buffer.from(p.bytes.buffer, p.bytes.byteOffset, Math.min(1024, p.bytes.length)).includes("%PDF-")) throw new UploadError(notPdf(name), 422);
    const [known] = await db.select({ id: setupDocuments.id }).from(setupDocuments).where(mine);
    if (!known) {
      await db
        .delete(setupDocuments)
        .where(and(eq(setupDocuments.userId, userId), eq(setupDocuments.status, "uploading"), lt(setupDocuments.updatedAt, new Date(Date.now() - STALE_MINUTES * 60_000))));
      await roomForOneMore(db, userId);
      const [row] = await db
        .insert(setupDocuments)
        .values({ id: p.id, userId, name, kind: "pdf", sizeBytes: p.size, data: p.bytes, status })
        .onConflictDoNothing({ target: setupDocuments.id })
        .returning({ id: setupDocuments.id });
      if (row) return { received: end, finished: status === "ready" };
    }
  } else {
    const [row] = await db
      .update(setupDocuments)
      .set({ data: sql`${setupDocuments.data} || ${sql.param(p.bytes, setupDocuments.data)}`, status })
      .where(and(mine, eq(setupDocuments.status, "uploading"), eq(setupDocuments.sizeBytes, p.size), sql`octet_length(${setupDocuments.data}) = ${p.offset}`))
      .returning({ id: setupDocuments.id });
    if (row) return { received: end, finished: status === "ready" };
  }
  const [row] = await db.select({ status: setupDocuments.status, size: setupDocuments.sizeBytes, received: length }).from(setupDocuments).where(mine);
  if (!row || row.size !== p.size) throw new UploadError(GONE, 404);
  if (row.status !== "uploading") return { received: row.size, finished: false };
  if (row.received >= end) return { received: row.received, finished: false };
  throw new UploadError("A part of the file is missing. Add the file again.", 409);
}

/** Removes an upload that did not finish. A complete document is left alone. */
export async function dropUpload(db: Db, userId: string, documentId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) return;
  await db.delete(setupDocuments).where(and(eq(setupDocuments.userId, userId), eq(setupDocuments.id, documentId), eq(setupDocuments.status, "uploading")));
}
