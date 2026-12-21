import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { users } from "@/db/schema";

/** Local hour and date of an instant in a time zone. */
export function localParts(at: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** Today's date (yyyy-mm-dd) where the user is. */
export async function todayFor(db: Db, userId: string, now = new Date()) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  return localParts(now, user?.timeZone ?? "UTC").date;
}
