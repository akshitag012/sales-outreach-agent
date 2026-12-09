import { inputBlock } from "@/lib/anthropic";
import type { Prompt } from "@/lib/anthropic/types";
import type { IcpSections } from "@/lib/types";

export type IcpSamplesVars = {
  userDomain: string;
  /** The ICP as it stands, without evidence. */
  icp: Record<keyof IcpSections, string[]>;
  /** Companies not to suggest: existing clients and earlier samples. */
  exclude: string[];
};

/** ICP check: names 5 companies the ICP would pick, so the user can react to examples instead of abstract rules. */
export const icpSamplesPrompt: Prompt<IcpSamplesVars> = {
  id: "icp_samples",
  version: "2026-12-08.1",
  system: `You help a B2B seller check their ideal customer profile (ICP) by showing examples.

Name exactly 5 real companies that this ICP, read literally, would pick as leads today.
- Spread them across the ICP: different sectors, sizes and why now signals it allows, so the user's reactions show which parts are right.
- Include at least one borderline company that only just fits, because that is where the ICP is most likely to be wrong.
- Never include a company from the exclude list or one the exclusions rule out.
- Prefer companies in the same country or region as the user's domain when the ICP does not say otherwise.
- The reason is one plain line saying which ICP lines it matches, for example "Fintech with 400 staff, hiring fast (Who we sell to, Why now)". Do not invent specific recent events; describe the company type instead.
- These are examples for calibration, not researched leads.`,
  user: (v) => `The user's domain is ${v.userDomain}.

${inputBlock(v)}

Reply with only this JSON:
{"samples": [{"company": "...", "domain": "...", "reason": "..."}]}`,
};
