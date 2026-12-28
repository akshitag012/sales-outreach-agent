import { and, eq, inArray, notInArray, or } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { clients, users } from "@/db/schema";
import { runStep } from "@/lib/llm";
import { domainOf, emailAddress, isExternal } from "@/lib/domains";
import type { GoogleApi } from "@/lib/google";
import { getAccessToken } from "@/lib/google/tokens";
import { companyKey } from "@/lib/services/connections";
import { EMAIL_EVIDENCE, type ClientEvidence, type ClientRelation } from "@/lib/types";
import { clientDiscoveryPrompt, type ClientDiscoveryVars } from "@/prompts/client-discovery";

const DiscoverySchema = z.object({
  clients: z.array(
    z.object({
      company: z.string().min(1),
      domain: z.string().optional().nullable(),
      evidenceType: z.enum(["proposal", "invoice", "signed_document", "repeat_meetings", "other"]),
      evidenceRef: z.string(),
      note: z.string().optional().nullable(),
    }),
  ),
});

/** Gmail search for commercial evidence over the last 12 months. */
export const DISCOVERY_QUERY =
  'newer_than:1y (invoice OR proposal OR quotation OR "purchase order" OR SOW OR "statement of work" OR agreement OR contract OR signed OR docusign OR "PO")';

const MAX_CANDIDATES = 80;

/**
 * I1: client discovery. Reads headers and snippets only, asks the model which external
 * domains are paying clients, and stores company, evidence type and a link. No message bodies are stored.
 */
/** A proposal alone is a conversation; an invoice, a contract or regular meetings are work. */
const relationFrom = (evidence: ClientEvidence): ClientRelation => (evidence === "proposal" ? "talking" : "current");

export async function discoverClients(db: Db, userId: string, google: GoogleApi) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new Error("User not found");
  await db.update(users).set({ discoveryStatus: "running", discoveryError: null }).where(eq(users.id, userId));
  try {
    const token = await getAccessToken(db, userId, google);
    const me = user.email;
    const userDomain = domainOf(me);
    const now = new Date();
    const [messages, events] = await Promise.all([
      google.searchMessages(token, DISCOVERY_QUERY, 300),
      google.listEvents(token, { timeMin: new Date(now.getTime() - 365 * 86_400_000), timeMax: now }),
    ]);

    const byDomain = new Map<string, ClientDiscoveryVars["candidates"][number]>();
    const bucket = (d: string) => {
      let c = byDomain.get(d);
      if (!c) byDomain.set(d, (c = { domain: d, messages: [], meetings: [] }));
      return c;
    };
    const links = new Map<string, string>();
    for (const m of messages) {
      const fromMe = emailAddress(m.from) === me || domainOf(m.from) === userDomain;
      const parties = fromMe ? [...m.to, ...m.cc] : [m.from];
      const domains = new Set(parties.map(domainOf).filter((d) => isExternal(d, userDomain)));
      for (const d of domains) {
        bucket(d).messages.push({
          id: m.id,
          direction: fromMe ? "sent" : "received",
          subject: m.subject.slice(0, 160),
          snippet: m.snippet.slice(0, 200),
          date: m.date,
        });
      }
      links.set(m.id, `https://mail.google.com/mail/u/0/#all/${m.threadId}`);
    }
    for (const e of events) {
      const domains = new Set(e.attendees.map(domainOf).filter((d) => isExternal(d, userDomain)));
      for (const d of domains) bucket(d).meetings.push({ id: e.id, summary: e.summary.slice(0, 120), date: e.start });
      if (e.htmlLink) links.set(e.id, e.htmlLink);
    }

    const candidates = [...byDomain.values()]
      .sort((a, b) => b.messages.length + b.meetings.length * 2 - (a.messages.length + a.meetings.length * 2))
      .slice(0, MAX_CANDIDATES)
      .map((c) => ({ ...c, messages: c.messages.slice(0, 8), meetings: c.meetings.slice(0, 6) }));

    let found: z.infer<typeof DiscoverySchema>["clients"] = [];
    if (candidates.length > 0) {
      const { data } = await runStep(db, {
        userId,
        prompt: clientDiscoveryPrompt,
        vars: { userDomain, focus: user.discoveryFocus, candidates },
        schema: DiscoverySchema,
        tier: "sonnet",
        // Up to 80 candidates, each with a line of evidence, plus the model's thinking.
        maxTokens: 16_000,
      });
      // Guardrail: evidence must point at a message or event we actually read.
      found = data.clients.filter((c) => links.has(c.evidenceRef));
    }

    const seen = new Set<string>();
    const rows = found
      .filter((c) => {
        const key = (c.domain ?? c.company).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((c) => ({
        userId,
        company: c.company,
        domain: c.domain ?? null,
        evidenceType: c.evidenceType,
        evidenceRef: c.evidenceRef,
        evidenceUrl: links.get(c.evidenceRef) ?? null,
        evidenceNote: c.note ?? null,
        kept: true,
        relation: relationFrom(c.evidenceType),
      }));

    await db.transaction(async (tx) => {
      // Only what an earlier scan found is replaced. Clients the user typed, changed or added with documents stay.
      const old = await tx.query.clients.findMany({ where: and(eq(clients.userId, userId), eq(clients.edited, false), inArray(clients.evidenceType, [...EMAIL_EVIDENCE])) });
      const kept = await tx
        .select({ company: clients.company, domain: clients.domain })
        .from(clients)
        .where(and(eq(clients.userId, userId), or(eq(clients.edited, true), notInArray(clients.evidenceType, [...EMAIL_EVIDENCE]))));
      const known = new Set(kept.flatMap((c) => [companyKey(c.company), c.domain?.toLowerCase()]).filter(Boolean));
      const fresh = rows.filter((r) => !known.has(companyKey(r.company)) && !(r.domain && known.has(r.domain.toLowerCase())));
      for (const r of fresh) {
        // A client found before keeps its row, with what documents and notes said about it since.
        const i = old.findIndex((o) => companyKey(o.company) === companyKey(r.company) || (!!r.domain && o.domain?.toLowerCase() === r.domain.toLowerCase()));
        const [was] = i < 0 ? [] : old.splice(i, 1);
        if (!was) await tx.insert(clients).values(r);
        else await tx.update(clients).set({ ...r, relation: was.relation === relationFrom(was.evidenceType) ? r.relation : was.relation }).where(and(eq(clients.userId, userId), eq(clients.id, was.id)));
      }
      if (old.length) await tx.delete(clients).where(and(eq(clients.userId, userId), inArray(clients.id, old.map((o) => o.id))));
      await tx
        .update(users)
        .set({ discoveryStatus: "done", discoveredAt: new Date() })
        .where(eq(users.id, userId));
    });
    return rows.length;
  } catch (e) {
    await db
      .update(users)
      .set({ discoveryStatus: "failed", discoveryError: (e as Error).message.slice(0, 500) })
      .where(eq(users.id, userId));
    throw e;
  }
}
