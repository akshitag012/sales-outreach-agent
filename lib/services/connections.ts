/**
 * Warm paths to a lead, from the user's own data only: their LinkedIn connections export, and the people at the
 * lead's company they have emailed or been emailed by. Nothing is read from LinkedIn.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { connections, leads } from "@/db/schema";
import { track } from "@/lib/analytics";
import type { GoogleApi } from "@/lib/google";
import { getAccessToken } from "@/lib/google/tokens";
import { normalizeDomain } from "@/lib/domains";

type Lead = typeof leads.$inferSelect;

export class ConnectionsError extends Error {}

const SUFFIXES = new Set(["pvt", "private", "ltd", "limited", "inc", "incorporated", "llp", "llc", "corp", "corporation", "co", "company", "plc", "gmbh", "the"]);

/** "Halden Software Pvt. Ltd." and "halden software" give the same key. */
export function companyKey(name: string | null | undefined): string | null {
  if (!name) return null;
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !SUFFIXES.has(w));
  return words.length ? words.join(" ") : null;
}

/** Splits one CSV line, with quoted fields that may hold commas and doubled quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
/** LinkedIn writes "15 Mar 2024". */
function isoDate(v: string | undefined): string | null {
  const m = v?.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (!m) return null;
  const mm = MONTHS[m[2]!.toLowerCase()];
  return mm ? `${m[3]}-${mm}-${m[1]!.padStart(2, "0")}` : null;
}

export type ParsedConnection = { fullName: string; company: string | null; position: string | null; email: string | null; profileUrl: string | null; connectedOn: string | null };

/**
 * Reads LinkedIn's Connections.csv (Settings, Data privacy, Get a copy of your data). The file opens with a few
 * "Notes" lines before the header row, which are skipped.
 */
export function parseLinkedInConnections(csv: string): ParsedConnection[] {
  const lines = csv.replace(/^﻿/, "").split(/\r?\n/);
  const headerAt = lines.findIndex((l) => /first name/i.test(l) && /last name/i.test(l));
  if (headerAt < 0) throw new ConnectionsError("This does not look like LinkedIn's Connections.csv: there is no First Name, Last Name header.");
  const head = splitCsvLine(lines[headerAt]!).map((h) => h.toLowerCase());
  const col = (name: string) => head.indexOf(name);
  const [first, last, url, email, company, position, connected] = ["first name", "last name", "url", "email address", "company", "position", "connected on"].map(col);
  const out: ParsedConnection[] = [];
  for (const line of lines.slice(headerAt + 1)) {
    if (!line.trim()) continue;
    const v = splitCsvLine(line);
    const get = (i: number | undefined) => (i !== undefined && i >= 0 ? v[i] || null : null);
    const fullName = [get(first), get(last)].filter(Boolean).join(" ").trim();
    if (!fullName) continue;
    const profileUrl = get(url);
    out.push({
      fullName,
      company: get(company),
      position: get(position),
      email: get(email),
      // Stored as written in the user's own export. The app never opens it.
      profileUrl: profileUrl && /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(profileUrl) ? profileUrl : null,
      connectedOn: isoDate(get(connected) ?? undefined),
    });
  }
  return out;
}

/** Replaces the user's saved connections with the uploaded file. */
export async function importConnections(db: Db, userId: string, csv: string) {
  if (csv.length > 10_000_000) throw new ConnectionsError("The file is larger than 10 MB. Upload LinkedIn's Connections.csv only.");
  const rows = parseLinkedInConnections(csv);
  if (!rows.length) throw new ConnectionsError("The file has no connections in it.");
  await db.transaction(async (tx) => {
    await tx.delete(connections).where(eq(connections.userId, userId));
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(connections).values(rows.slice(i, i + 500).map((r) => ({ userId, ...r, companyKey: companyKey(r.company) })));
    }
  });
  await track(db, userId, "connections_imported", { count: rows.length });
  return rows.length;
}

export async function connectionCount(db: Db, userId: string) {
  return db.$count(connections, eq(connections.userId, userId));
}

export type WarmConnection = { fullName: string; position: string | null; connectedOn: string | null };

/** People in the user's LinkedIn connections who work at each lead's company, keyed by lead id. */
export async function connectionsAtLeads(db: Db, userId: string, ls: Pick<Lead, "id" | "company">[]) {
  const keys = new Map(ls.map((l) => [l.id, companyKey(l.company)]));
  const wanted = [...new Set([...keys.values()].filter((k): k is string => !!k))];
  const out = new Map<string, WarmConnection[]>();
  if (!wanted.length) return out;
  const rows = await db
    .select({ fullName: connections.fullName, position: connections.position, connectedOn: connections.connectedOn, companyKey: connections.companyKey })
    .from(connections)
    .where(and(eq(connections.userId, userId), inArray(connections.companyKey, wanted)));
  for (const [leadId, key] of keys) {
    out.set(leadId, rows.filter((r) => r.companyKey === key).map(({ fullName, position, connectedOn }) => ({ fullName, position, connectedOn })));
  }
  return out;
}

export type InboxContact = { name: string; email: string; lastDate: string; direction: "from them" | "to them" | "both" };

/** "Meera Krishnan <meera@x.com>" to its parts. */
function parseAddress(v: string): { name: string; email: string } | null {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/) ?? v.match(/^\s*()([^\s<>]+@[^\s<>]+)\s*$/);
  if (!m) return null;
  const email = m[2]!.trim().toLowerCase();
  return { name: m[1]!.trim() || email, email };
}

/** People at the lead's domain in the user's Gmail over the last 2 years, from message headers only. */
export async function inboxContactsAt(db: Db, userId: string, leadId: string, google: GoogleApi): Promise<InboxContact[]> {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) });
  if (!lead) throw new ConnectionsError("Lead not found");
  const domain = normalizeDomain(lead.domain ?? lead.website);
  if (!domain) return [];
  const token = await getAccessToken(db, userId, google);
  const [from, to] = await Promise.all([google.searchMessages(token, `from:@${domain} newer_than:2y`, 25), google.searchMessages(token, `to:@${domain} newer_than:2y`, 25)]);
  const people = new Map<string, InboxContact>();
  const add = (raw: string, date: string, dir: "from them" | "to them") => {
    const a = parseAddress(raw);
    if (!a || !a.email.endsWith(`@${domain}`)) return;
    const p = people.get(a.email);
    const day = date.slice(0, 10);
    if (!p) people.set(a.email, { name: a.name, email: a.email, lastDate: day, direction: dir });
    else {
      if (p.direction !== dir) p.direction = "both";
      if (day > p.lastDate) p.lastDate = day;
      if (p.name === p.email && a.name !== a.email) p.name = a.name;
    }
  };
  for (const m of from) add(m.from, m.date, "from them");
  for (const m of to) for (const r of [...m.to, ...m.cc]) add(r, m.date, "to them");
  return [...people.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate)).slice(0, 8);
}

/** The person the user and the lead both know. Drafts written after this may mention them. */
export async function setWarmIntro(db: Db, userId: string, leadId: string, name: string) {
  const v = name.trim().slice(0, 200) || null;
  const [row] = await db.update(leads).set({ warmIntro: v }).where(and(eq(leads.userId, userId), eq(leads.id, leadId))).returning({ id: leads.id });
  if (!row) throw new ConnectionsError("Lead not found");
  await track(db, userId, "warm_intro_set", { leadId, set: !!v });
}
