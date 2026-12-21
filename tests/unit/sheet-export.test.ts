import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixtureGoogle, sheets } from "@/lib/google/fixture";
import { liveGoogle } from "@/lib/google/live";
import { saveConnection } from "@/lib/google/tokens";
import { CONNECT_SCOPES, SHEET_SCOPE } from "@/lib/google/types";
import { CSV_COLUMNS } from "@/lib/services/export";
import { exportToSheet, SheetPermissionError, sheetState } from "@/lib/services/sheet-export";
import { createUser, testDb } from "../helpers";

describe("E2: export to a Google Sheet", () => {
  let db: Db;
  const google = fixtureGoogle();
  beforeEach(async () => {
    db = await testDb();
    sheets().clear();
  });

  async function userWith(email: string, company: string, sheet = true) {
    const user = await createUser(db, email);
    await saveConnection(db, user.id, await google.exchangeCode(`fixture-code${sheet ? "+sheet" : ""}:${email}`, ""), email);
    await db.insert(s.leads).values({ userId: user.id, company, reason: "=1+1" });
    return user;
  }

  it("asks for the Drive permission only when exporting", () => {
    expect(CONNECT_SCOPES).not.toContain(SHEET_SCOPE);
    const url = (extraScopes?: string[]) => liveGoogle.authUrl({ state: "s", redirectUri: "https://x.test", extraScopes });
    expect(url()).not.toContain("drive");
    expect(new URL(url([SHEET_SCOPE])).searchParams.get("scope")!.split(" ")).toEqual([...CONNECT_SCOPES, SHEET_SCOPE]);
  });

  it("refuses without that permission", async () => {
    const user = await userWith("a@example.com", "Acme", false);
    await expect(exportToSheet(db, user.id, google)).rejects.toBeInstanceOf(SheetPermissionError);
    expect(sheets().size).toBe(0);
  });

  it("keeps one sheet per user, holding only that user's leads", async () => {
    const [a, b] = [await userWith("a@example.com", "Acme"), await userWith("b@example.com", "Bolt")];
    const first = await exportToSheet(db, a.id, google);
    await exportToSheet(db, b.id, google);
    await db.insert(s.leads).values({ userId: a.id, company: "Another" });
    const again = await exportToSheet(db, a.id, google);
    expect(again).toEqual({ url: first.url, leads: 2 });
    expect(sheets().size).toBe(2);
    const mine = [...sheets().values()].find((x) => x.owner === "a@example.com")!.rows;
    expect(mine[0]).toEqual([...CSV_COLUMNS]);
    expect(mine.slice(1).map((r: string[]) => r[0]).sort()).toEqual(["Acme", "Another"]);
  });

  it("makes a new sheet when the old one was deleted", async () => {
    const user = await userWith("a@example.com", "Acme");
    await exportToSheet(db, user.id, google);
    const before = (await sheetState(db, user.id)).url;
    const [id] = sheets().keys();
    sheets().delete(id!);
    sheets().set("someone-else", { owner: "x", rows: [] });
    const after = await exportToSheet(db, user.id, google);
    expect(after.url).not.toBe(before);
    expect((await sheetState(db, user.id)).url).toBe(after.url);
  });
});

describe("Writing through the Sheets API", () => {
  afterEach(() => vi.unstubAllGlobals());
  type Req = Record<string, { rows?: { values: { userEnteredValue?: { stringValue: string } }[] }[] } & Record<string, unknown>>;
  function stub(tabs: number[] | number) {
    const bodies: { requests: Req[] }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
      if (init.method === "POST") {
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({});
      }
      return typeof tabs === "number" ? new Response("", { status: tabs }) : Response.json({ sheets: tabs.map((sheetId) => ({ properties: { sheetId } })) });
    });
    return bodies;
  }

  it("replaces the tab in one request, with every value as text", async () => {
    const bodies = stub([1]);
    expect(await liveGoogle.writeSheet("t", "id", [["company", "reason"], ["Acme", "=1+1"]])).toBe(true);
    expect(bodies).toHaveLength(1);
    const reqs = bodies[0]!.requests;
    expect(reqs.map((r) => Object.keys(r)[0])).toEqual(["updateSheetProperties", "updateCells", "updateCells"]);
    expect(reqs[2]!.updateCells!.rows![1]!.values[1]).toEqual({ userEnteredValue: { stringValue: "=1+1" } });
  });

  it("adds the tab back when the user removed it", async () => {
    const bodies = stub([7]);
    await liveGoogle.writeSheet("t", "id", [["company"]]);
    expect(Object.keys(bodies[0]!.requests[0]!)[0]).toBe("addSheet");
  });

  it("reports a deleted sheet, and does not hide other failures", async () => {
    stub(404);
    expect(await liveGoogle.writeSheet("t", "id", [["company"]])).toBe(false);
    stub(500);
    await expect(liveGoogle.writeSheet("t", "id", [["company"]])).rejects.toThrow("500");
  });
});
