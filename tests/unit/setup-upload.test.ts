import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { MAX_FILE_BYTES, PART_BYTES } from "@/lib/setup/limits";
import { createUser, testDb } from "../helpers";

const at = vi.hoisted(() => ({ session: null as string | null, db: null as unknown, queued: [] as unknown[] }));
vi.mock("@/auth", () => ({
  auth: async () => (at.session ? { user: { id: at.session } } : null),
  // The workspace, which for an admin may be another one than their own.
  requireUser: async () => ({ db: at.db, user: { id: at.session } }),
}));
vi.mock("@/lib/jobs", () => ({ enqueue: async (name: string, data: unknown) => void at.queued.push([name, data]) }));

import { DELETE, POST } from "@/app/api/setup/documents/route";

let db: Db;
let me: string;
let other: string;

beforeEach(async () => {
  db = await testDb();
  me = (await createUser(db, "maya@halden.test")).id;
  other = (await createUser(db, "someone@else.test")).id;
  Object.assign(at, { session: me, db, queued: [] });
});

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(PART_BYTES * 2 + 500, 65)]);
type Part = { id: string; offset: number; bytes: Buffer; size?: number; name?: string; headers?: Record<string, string> };
const request = (p: Part, method = "POST") =>
  new NextRequest("https://app.halden.test/api/setup/documents", {
    method,
    headers: { host: "app.halden.test", origin: "https://app.halden.test", "x-workspace-id": at.session ?? "", "x-document-id": p.id, "x-part-offset": String(p.offset), "x-file-size": String(p.size ?? PDF.length), "x-file-name": encodeURIComponent(p.name ?? "Proposal to Hotel Aster.pdf"), ...p.headers },
    ...(method === "POST" ? { body: new Uint8Array(p.bytes) } : {}),
  });
const send = async (p: Part) => {
  const res = await POST(request(p));
  return { status: res.status, ...((await res.json()) as { received?: number; error?: string }) };
};
const part = (id: string, offset: number): Part => ({ id, offset, bytes: PDF.subarray(offset, offset + PART_BYTES) });
const rows = (userId = me) => db.query.setupDocuments.findMany({ where: eq(s.setupDocuments.userId, userId) });

describe("Adding a PDF in parts", () => {
  it("puts the parts together in order, then queues the document for reading once", async () => {
    const id = randomUUID();
    expect(await send(part(id, 0))).toEqual({ status: 200, id, received: PART_BYTES });
    expect((await rows())[0]).toMatchObject({ id, status: "uploading", kind: "pdf", name: "Proposal to Hotel Aster.pdf", sizeBytes: PDF.length });
    expect(at.queued).toEqual([]);
    expect(await send(part(id, PART_BYTES))).toMatchObject({ status: 200, received: PART_BYTES * 2 });
    // The reply to this part was lost, so the browser sends it again.
    expect(await send(part(id, PART_BYTES))).toMatchObject({ status: 200, received: PART_BYTES * 2 });
    expect(await send(part(id, PART_BYTES * 2))).toMatchObject({ status: 200, received: PDF.length });
    expect(await send(part(id, PART_BYTES * 2))).toMatchObject({ status: 200, received: PDF.length });
    const [doc] = await rows();
    expect(doc!.status).toBe("ready");
    expect(Buffer.compare(Buffer.from(doc!.data!), PDF)).toBe(0);
    expect(at.queued).toEqual([["setup/document.added", { userId: me, documentId: id }]]);
  });

  it("refuses a file from a page that shows another client than the one open now", async () => {
    const id = randomUUID();
    const res = await POST(request({ ...part(id, 0), headers: { "x-workspace-id": other } }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Another client was opened");
    expect([await rows(me), await rows(other)]).toEqual([[], []]);
    await send(part(id, 0));
    await DELETE(request({ ...part(id, 0), headers: { "x-workspace-id": other } }, "DELETE"));
    expect((await rows()).length).toBe(1);
  });

  it("takes a small file in one part, and the same first part twice", async () => {
    const id = randomUUID();
    const bytes = Buffer.from("%PDF-1.4 small");
    expect(await send({ id, offset: 0, bytes, size: bytes.length })).toMatchObject({ status: 200, received: bytes.length });
    expect(await send({ id, offset: 0, bytes, size: bytes.length })).toMatchObject({ status: 200, received: bytes.length });
    expect((await rows()).map((d) => d.status)).toEqual(["ready"]);
    expect(at.queued.length).toBe(1);
  });

  it("refuses a missing part and removes the unfinished file", async () => {
    const id = randomUUID();
    await send(part(id, 0));
    expect(await send(part(id, PART_BYTES * 2))).toEqual({ status: 409, error: "A part of the file is missing. Add the file again." });
    expect(await rows()).toEqual([]);
  });

  it("refuses what is not a PDF, is too big, or grows past its size", async () => {
    const id = randomUUID();
    const html = Buffer.from("<html>not a pdf</html>");
    expect(await send({ id, offset: 0, bytes: html, size: html.length, name: "page.pdf" })).toEqual({ status: 422, error: "page.pdf is not a PDF the app can open. Open it on your computer, save it as a PDF again and add that one." });
    expect((await send({ ...part(id, 0), size: MAX_FILE_BYTES + 1 })).status).toBe(413);
    expect((await send({ ...part(id, 0), size: 10 })).status).toBe(400);
    expect((await send({ ...part(id, 0), bytes: PDF.subarray(0, PART_BYTES + 1) })).status).toBe(413);
    expect((await send({ ...part(id, 0), offset: -1 })).status).toBe(400);
    expect((await send(part("not-an-id", 0))).status).toBe(400);
    expect(await rows()).toEqual([]);
    expect(at.queued).toEqual([]);
  });

  it("never lets one user add to, replace or remove another user's document", async () => {
    const id = randomUUID();
    await send(part(id, 0));
    at.session = other;
    expect(await send(part(id, PART_BYTES))).toEqual({ status: 404, error: "This upload is no longer open. Add the file again." });
    expect((await send(part(id, 0))).status).toBe(404);
    expect((await DELETE(request({ id, offset: 0, bytes: PDF }, "DELETE"))).status).toBe(204);
    expect(await rows(other)).toEqual([]);
    const [mine] = await rows();
    expect(mine).toMatchObject({ id, status: "uploading" });
    expect(mine!.data!.length).toBe(PART_BYTES);
  });

  it("refuses requests from another site and from someone who is not signed in", async () => {
    const id = randomUUID();
    for (const headers of [{ origin: "https://evil.test" }, { origin: "null" }, { origin: "" }]) expect((await send({ ...part(id, 0), headers })).status).toBe(403);
    expect((await DELETE(request({ ...part(id, 0), headers: { origin: "https://evil.test" } }, "DELETE"))).status).toBe(403);
    // Behind a proxy the app's own address is in x-forwarded-host.
    expect((await send({ ...part(id, 0), headers: { host: "internal:3000", "x-forwarded-host": "app.halden.test" } })).status).toBe(200);
    at.session = null;
    expect(await send(part(id, 0))).toEqual({ status: 401, error: "Sign in again to add files." });
  });

  it("removes an upload the browser gave up on, but never a finished document", async () => {
    const [open, done] = [randomUUID(), randomUUID()];
    await send(part(open, 0));
    const bytes = Buffer.from("%PDF-1.4 small");
    await send({ id: done, offset: 0, bytes, size: bytes.length });
    for (const id of [open, done]) await DELETE(request({ id, offset: 0, bytes }, "DELETE"));
    expect((await rows()).map((d) => d.id)).toEqual([done]);
  });

  it("holds 10 files, and clears uploads left behind by a closed tab", async () => {
    const values = (n: number, v: Partial<typeof s.setupDocuments.$inferInsert> = {}) => Array.from({ length: n }, (_, i) => ({ userId: me, name: `${i}.pdf`, kind: "pdf" as const, sizeBytes: 5, ...v }));
    await db.insert(s.setupDocuments).values(values(9));
    const [stale] = await db.insert(s.setupDocuments).values(values(1, { status: "uploading", updatedAt: new Date(Date.now() - 3_600_000) })).returning();
    expect((await send(part(randomUUID(), 0))).status).toBe(200);
    expect((await rows()).map((d) => d.id)).not.toContain(stale!.id);
    expect(await send(part(randomUUID(), 0))).toEqual({ status: 422, error: "You can add up to 10 files. Remove one first." });
  });
});
