/**
 * Blinded human review. The reviewer's page gets outputs with no model, provider, cost, speed or automatic score,
 * in an order shuffled per group by the run's stored seed. Models are revealed only after the run is unblinded,
 * which also closes it to new reviews.
 */
import { createHmac } from "node:crypto";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AboutLine } from "@/lib/types";
import { readJsonl, type Evidence, type LeadOutput, type Output, type Run } from "./store";

const score = z.number().int().min(1).max(5);
const base = { itemId: z.string().min(1), reviewer: z.string().trim().min(1).max(60), decision: z.enum(["accept", "reject"]), note: z.string().trim().max(2000).default("") };
export const LeadReviewSchema = z
  .object({
    ...base,
    kind: z.literal("lead"),
    scores: z
      .object({
        fit: score,
        /** Is each claim backed by its cited URL? */
        grounding: z.enum(["yes", "partial", "no"]),
        /** Ticked when the field is there and looks right. Email also needs its source. */
        contact: z.object({ name: z.boolean(), title: z.boolean(), email: z.boolean(), linkedin: z.boolean() }).strict(),
      })
      .strict(),
  })
  .strict();
export const DraftReviewSchema = z
  .object({ ...base, kind: z.literal("draft"), scores: z.object({ accuracy: score, relevance: score, tone: score }).strict() })
  .strict();
export const ReviewSchema = z.discriminatedUnion("kind", [LeadReviewSchema, DraftReviewSchema]);
export type Review = z.infer<typeof ReviewSchema> & { at: string };

export type BlindItem = { id: string; label: string; kind: "lead" | "draft" } & (
  | { kind: "lead"; lead: LeadOutput["lead"]; evidence: Evidence[] }
  | { kind: "draft"; channel: string; subject: string | null; body: string }
);
export type BlindGroup = {
  id: string;
  kind: "lead" | "draft";
  title: string;
  /** What every candidate in the group was given. */
  given:
    | { sellsTo: string[]; whyNow: string[]; contacts: string[]; exclusions: string[]; fitRule: string[] }
    | {
        person: string;
        reason: string;
        reasonDate: string;
        caresAbout: string | null;
        evidence: Evidence[];
        about: AboutLine[];
        earlier: { date: string; subject: string }[];
        sent: { sentAt: string; subject: string | null; body: string }[];
        feedback: string[];
      };
  items: BlindItem[];
};

const hmac = (seed: string, text: string) => createHmac("sha256", seed).update(text).digest("hex");
export const blindId = (seed: string, o: Output) => hmac(seed, `id|${o.armId}|${o.kind}|${o.itemId}|${o.key}`).slice(0, 16);

/** Search engines and models tag links with their own name (utm_source=...), which would give the model away. */
export function cleanUrl(u: string | null): string | null {
  if (!u) return null;
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|ref$|source$)/i.test(k)) x.searchParams.delete(k);
    return x.toString();
  } catch {
    return u;
  }
}

export function blindGroups(run: Run): BlindGroup[] {
  const seed = run.manifest.blindSeed;
  const ordered = (outputs: Output[]) =>
    outputs
      .map((o) => ({ o, id: blindId(seed, o) }))
      .sort((a, b) => hmac(seed, `order|${a.id}`).localeCompare(hmac(seed, `order|${b.id}`)))
      .map(({ o, id }, i) => ({ o, id, label: String(i + 1) }));
  const groups: BlindGroup[] = [];
  for (const item of run.set.items.filter((i) => run.manifest.itemIds.includes(i.id))) {
    const leads = run.outputs.filter((o) => o.kind === "lead" && o.itemId === item.id);
    if (leads.length) {
      groups.push({
        id: `${item.id}-leads`,
        kind: "lead",
        title: `Leads for ${item.sender.signature.split("\n")[1] ?? item.sender.name}`,
        given: {
          sellsTo: item.icp.whoWeSellTo.map((l) => l.text),
          whyNow: item.icp.whyNowSignals.map((l) => l.text),
          contacts: item.icp.whoToContact.map((l) => `${l.title} (${l.subPersona})`),
          exclusions: item.icp.exclusions.map((l) => l.text),
          fitRule: item.icp.fitScoreRule.map((l) => l.text),
        },
        items: ordered(leads).map(({ o, id, label }) => {
          const { lead, evidence } = o as LeadOutput;
          return {
            id,
            label,
            kind: "lead",
            lead: {
              company: lead.company,
              website: cleanUrl(lead.website),
              stakeholderName: lead.stakeholderName,
              title: lead.title,
              subPersona: lead.subPersona,
              email: lead.email,
              emailSource: cleanUrl(lead.emailSource),
              linkedinUrl: cleanUrl(lead.linkedinUrl),
              reason: lead.reason,
              reasonGuess: lead.reasonGuess ?? null,
              reasonUrl: cleanUrl(lead.reasonUrl),
              reasonDate: lead.reasonDate,
              about: lead.about.map((a) => ({ text: a.text, url: cleanUrl(a.url), date: a.date, guess: a.guess })),
            },
            evidence: evidence.map((e) => ({ url: cleanUrl(e.url)!, publishedOn: e.publishedOn, quote: e.quote, kind: e.kind })),
          };
        }),
      });
    }
    for (const fixed of item.draftLeads) {
      for (const channel of ["email", "linkedin"] as const) {
        const drafts = run.outputs.filter((o) => o.kind === "draft" && o.itemId === item.id && o.leadKey === fixed.key && o.channel === channel);
        if (!drafts.length) continue;
        const contact = item.icp.whoToContact.find((c) => c.subPersona === fixed.subPersona);
        groups.push({
          id: `${item.id}-${fixed.key}-${channel}`,
          kind: "draft",
          title: `${channel === "email" ? "Email" : "LinkedIn message"}${fixed.sent.length ? " (follow up 1)" : ""} from ${item.sender.name} to ${fixed.stakeholderName}`,
          given: {
            person: `${fixed.stakeholderName}, ${fixed.title}, ${fixed.company}`,
            reason: fixed.reason,
            reasonDate: fixed.reasonDate,
            caresAbout: contact?.caresAbout ?? null,
            evidence: fixed.evidence,
            about: fixed.about,
            earlier: fixed.priorContact,
            sent: fixed.sent.filter((m) => m.channel === channel).map((m) => ({ sentAt: m.sentAt, subject: m.subject, body: m.body })),
            feedback: item.feedbackNotes,
          },
          items: ordered(drafts).map(({ o, id, label }) => {
            const d = o as Extract<Output, { kind: "draft" }>;
            return { id, label, kind: "draft", channel: d.channel, subject: d.subject, body: d.body };
          }),
        });
      }
    }
  }
  return groups;
}

const REVIEWS = "reviews.jsonl";
const UNBLINDED = "unblinded.json";
export const isUnblinded = (dir: string) => existsSync(path.join(dir, UNBLINDED));
export function unblind(dir: string) {
  if (!isUnblinded(dir)) writeFileSync(path.join(dir, UNBLINDED), JSON.stringify({ at: new Date().toISOString() }));
}

export class ReviewClosedError extends Error {}

export function saveReview(run: Run, input: unknown): Review {
  if (isUnblinded(run.dir)) throw new ReviewClosedError("This run has been unblinded, so it no longer takes reviews.");
  const r = ReviewSchema.parse(input);
  const item = blindGroups(run).flatMap((g) => g.items).find((i) => i.id === r.itemId);
  if (!item || item.kind !== r.kind) throw new Error("No such item in this run");
  const row: Review = { ...r, at: new Date().toISOString() };
  appendFileSync(path.join(run.dir, REVIEWS), JSON.stringify(row) + "\n");
  return row;
}

/** Each reviewer's latest review of each item. Every version stays in the file. */
export function loadReviews(dir: string): Review[] {
  const latest = new Map<string, Review>();
  for (const r of readJsonl<Review>(path.join(dir, REVIEWS))) latest.set(`${r.reviewer.toLowerCase()}|${r.itemId}`, r);
  return [...latest.values()];
}
