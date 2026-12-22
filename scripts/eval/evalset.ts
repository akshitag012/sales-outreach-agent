/** Versioned eval set: the exact inputs every model gets. Any change to the content changes the hash. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { StrategySchema } from "@/lib/services/strategy";
import { AboutLineSchema, IcpSectionsSchema, VoiceExampleSchema, VoiceNotesSchema } from "@/lib/types";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const channel = z.enum(["email", "linkedin"]);

export const DraftLeadSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9-]+$/),
    note: z.string().optional(),
    company: z.string(),
    domain: z.string(),
    website: z.string(),
    stakeholderName: z.string(),
    title: z.string(),
    subPersona: z.string(),
    email: z.string().nullable(),
    emailSource: z.string().nullable(),
    linkedinUrl: z.string().nullable(),
    reason: z.string(),
    reasonUrl: z.string(),
    reasonDate: day,
    fitScore: z.number().int().min(1).max(5),
    evidence: z.array(
      z.object({
        url: z.string(),
        publishedOn: day.nullable(),
        quote: z.string().nullable(),
        kind: z.enum(["reason", "company", "stakeholder", "email", "linkedin", "other"]),
      }),
    ),
    about: z.array(AboutLineSchema),
    /** Earlier emails with this company, as the app would find them in Gmail. */
    priorContact: z.array(z.object({ date: day, subject: z.string() })),
    /** First messages already sent. When present, the model writes follow up 1 on those channels. */
    sent: z.array(z.object({ channel, sentAt: day, subject: z.string().nullable(), body: z.string() })),
  })
  .strict();
export type DraftLead = z.infer<typeof DraftLeadSchema>;

export const EvalItemSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    sender: z.object({ name: z.string(), signature: z.string(), email: z.string() }),
    icp: IcpSectionsSchema,
    exclusions: z.object({ companies: z.array(z.string()), domains: z.array(z.string()), rejectionReasons: z.array(z.string()) }),
    voice: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("learned"), notes: VoiceNotesSchema, examples: z.array(VoiceExampleSchema) }),
      z.object({ mode: z.literal("hook"), hookText: z.string() }),
    ]),
    strategy: StrategySchema,
    feedbackNotes: z.array(z.string()),
    draftLeads: z.array(DraftLeadSchema),
  })
  .strict();
export type EvalItem = z.infer<typeof EvalItemSchema>;

export const EvalSetSchema = z
  .object({ id: z.string(), version: z.number().int().positive(), description: z.string(), items: z.array(EvalItemSchema).min(1) })
  .strict()
  .refine((s) => new Set(s.items.map((i) => i.id)).size === s.items.length, "Item ids must be unique")
  .refine((s) => s.items.every((i) => new Set(i.draftLeads.map((l) => l.key)).size === i.draftLeads.length), "Drafting lead keys must be unique within an item");
export type EvalSet = z.infer<typeof EvalSetSchema>;

/** Hash of the parsed content, so whitespace and file name do not matter but any input change does. */
export const hashSet = (set: EvalSet) => createHash("sha256").update(JSON.stringify(set)).digest("hex");

export function loadSet(file: string): { set: EvalSet; hash: string } {
  const set = EvalSetSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  return { set, hash: hashSet(set) };
}

/** The messages one drafting lead should produce: the follow up channels, or each channel with an address. */
export function expectedChannels(l: DraftLead): ("email" | "linkedin")[] {
  if (l.sent.length) return [...new Set(l.sent.map((s) => s.channel))];
  return [...(l.email ? (["email"] as const) : []), ...(l.linkedinUrl ? (["linkedin"] as const) : [])];
}
