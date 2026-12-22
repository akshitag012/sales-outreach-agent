/**
 * End to end live test of sample personas: research real leads, then draft to them, in a throwaway in-memory database.
 * Nothing is sent and no Gmail draft is created: the Google client here can only answer "no earlier emails".
 * Costs real money. Each persona's research stops at --max-usd, which the last call can pass by its own cost.
 *
 *   pnpm tsx --env-file=.env.local scripts/persona-run.ts --leads 2 --max-usd 0.8 evals/personas/brand-studio.json
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createPgliteDb } from "@/db";
import * as s from "@/db/schema";
import { saveConnection } from "@/lib/google/tokens";
import { liveCheckUrl } from "@/lib/links";
import { draftLeadMessages } from "@/lib/services/drafts";
import { researchNextLead } from "@/lib/services/research";
import { saveVoiceNotes } from "@/lib/services/voice";
import { IcpSectionsSchema, VoiceNotesSchema } from "@/lib/types";
import { evalGoogle } from "./eval/runner";

const PersonaSchema = z.object({
  id: z.string(),
  label: z.string(),
  sender: z.object({ name: z.string(), signature: z.string() }),
  icp: IcpSectionsSchema,
  /** null tests the starter voice, as a new user would get it. */
  voice: VoiceNotesSchema.nullable(),
});

async function runPersona(file: string, leadTarget: number, maxUsd: number, outDir: string) {
  const p = PersonaSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const db = await createPgliteDb();
  const [user] = await db.insert(s.users).values({ email: `${p.id}@sender.test`, ...p.sender }).returning();
  const userId = user!.id;
  const google = evalGoogle([]);
  await saveConnection(db, userId, { accessToken: "none", expiresAt: new Date("2100-01-01"), scope: "none" }, user!.email);
  const [icp] = await db.insert(s.icpVersions).values({ userId, version: 1, isCurrent: true, source: "discovery", sections: p.icp }).returning();
  if (p.voice) await saveVoiceNotes(db, userId, p.voice);
  const [run] = await db
    .insert(s.researchRuns)
    .values({ userId, icpVersionId: icp!.id, status: "running", leadTarget, costCapUsd: maxUsd, startedAt: new Date(), context: { excludedCompanies: [], excludedDomains: [], rejectionReasons: [] } })
    .returning();
  const skipped: string[] = [];
  for (let n = 0; ; ) {
    await db.update(s.researchRuns).set({ error: null }).where(eq(s.researchRuns.id, run!.id));
    const { done } = await researchNextLead(db, run!.id, { google, checkUrl: liveCheckUrl });
    const r = (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run!.id) }))!;
    if (r.leadsCompleted === n && r.error) skipped.push(r.error);
    n = r.leadsCompleted;
    console.log(`${p.id}: ${n}/${leadTarget} leads, USD ${r.costUsd.toFixed(3)}${r.error ? `, ${r.error.slice(0, 160)}` : ""}`);
    if (done) break;
  }
  const rows = await db.select().from(s.leads).where(eq(s.leads.userId, userId));
  for (const l of rows) await draftLeadMessages(db, userId, l.id, { google }).catch((e) => skipped.push(`draft for ${l.company}: ${(e as Error).message.slice(0, 200)}`));
  const result = {
    persona: p.label,
    skipped,
    calls: (await db.select().from(s.llmCalls)).map((c) => ({ step: c.step, model: c.model, costUsd: c.costUsd, ok: c.ok })),
    leads: await Promise.all(
      rows.map(async (l) => ({
        ...l,
        evidence: await db.select().from(s.evidence).where(eq(s.evidence.leadId, l.id)),
        drafts: (await db.select().from(s.messages).where(eq(s.messages.leadId, l.id))).map((m) => ({ channel: m.channel, status: m.status, subject: m.subject, text: m.generatedText, quality: m.quality })),
      })),
    ),
  };
  writeFileSync(`${outDir}/${p.id}.json`, JSON.stringify(result, null, 2));
  console.log(`${p.id}: done, ${rows.length} leads, total USD ${result.calls.reduce((a, c) => a + c.costUsd, 0).toFixed(3)}`);
}

(async () => {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { leads: { type: "string", default: "2" }, "max-usd": { type: "string" } } });
  const maxUsd = Number(values["max-usd"]);
  if (!(maxUsd > 0) || !positionals.length) throw new Error("Pass --max-usd (per persona) and at least one persona file");
  process.env.ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const outDir = `evals/persona-runs/${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
  mkdirSync(outDir, { recursive: true });
  for (const f of positionals) await runPersona(f, Number(values.leads), maxUsd, outDir);
  console.log(outDir);
  process.exit(0);
})();
