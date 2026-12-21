import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { googleConnections } from "@/db/schema";
import { track } from "@/lib/analytics";
import { getAccessToken } from "@/lib/google/tokens";
import { SHEET_SCOPE, type GoogleApi } from "@/lib/google/types";
import { leadRows } from "./export";

export class SheetPermissionError extends Error {
  constructor() {
    super("Google did not give the app permission to create a sheet. Tick that box when Google asks.");
  }
}

export const SHEET_FAILED = "The leads could not be written to Google Sheets. Please try again.";

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

/** Whether the user has allowed sheets, and the sheet made for them, if any. */
export async function sheetState(db: Db, userId: string) {
  const conn = await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) });
  return { allowed: !!conn?.scopes.split(/\s+/).includes(SHEET_SCOPE), url: conn?.leadsSheetId ? sheetUrl(conn.leadsSheetId) : null };
}

/** E2: writes every lead to one sheet in the user's own Drive, made on first use and again if it was deleted. */
export async function exportToSheet(db: Db, userId: string, google: GoogleApi) {
  const conn = await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) });
  if (!conn || !(await sheetState(db, userId)).allowed) throw new SheetPermissionError();
  const token = await getAccessToken(db, userId, google);
  const rows = await leadRows(db, userId);
  let id = conn.leadsSheetId;
  if (!id || !(await google.writeSheet(token, id, rows))) {
    id = await google.createSheet(token, "Outreach agent leads");
    // Saved before writing, so a failed write does not leave a second sheet behind on the next try.
    await db.update(googleConnections).set({ leadsSheetId: id }).where(eq(googleConnections.userId, userId));
    if (!(await google.writeSheet(token, id, rows))) throw new Error("The new sheet could not be written");
  }
  await track(db, userId, "leads_exported_to_sheet", { leads: rows.length - 1 });
  return { url: sheetUrl(id), leads: rows.length - 1 };
}
