import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as q from "@/db/queries/scoped";
import { createUser, seedUserGraph, testDb } from "../helpers";

let db: Db;
let a: Awaited<ReturnType<typeof seedUserGraph>>;
let aId: string;
let bId: string;

beforeAll(async () => {
  db = await testDb();
  aId = (await createUser(db, "a@example.com")).id;
  bId = (await createUser(db, "b@example.com")).id;
  a = await seedUserGraph(db, aId);
  await seedUserGraph(db, bId);
});

describe("cross user access", () => {
  it("user B cannot read user A's leads", async () => {
    expect(await q.getLead(db, bId, a.lead.id)).toBeUndefined();
    const bLeads = await q.listLeads(db, bId);
    expect(bLeads.map((l) => l.id)).not.toContain(a.lead.id);
    expect(bLeads.every((l) => l.userId === bId)).toBe(true);
    expect(await q.getLead(db, aId, a.lead.id)).toBeDefined();
  });

  it("user B cannot read user A's messages", async () => {
    expect(await q.getMessage(db, bId, a.message.id)).toBeUndefined();
    const bMessages = await q.listMessages(db, bId);
    expect(bMessages.every((m) => m.userId === bId)).toBe(true);
  });

  it("user B cannot read user A's ICP", async () => {
    expect(await q.getIcpVersion(db, bId, a.icp.id)).toBeUndefined();
    const current = await q.getCurrentIcp(db, bId);
    expect(current?.userId).toBe(bId);
  });

  it("user B cannot read user A's research run", async () => {
    expect(await q.getRun(db, bId, a.run.id)).toBeUndefined();
  });
});
