import { inputBlock } from "@/lib/anthropic";
import type { Prompt } from "@/lib/anthropic/types";

export type ClientDiscoveryVars = {
  userDomain: string;
  candidates: {
    domain: string;
    messages: { id: string; direction: "sent" | "received"; subject: string; snippet: string; date: string }[];
    meetings: { id: string; summary: string; date: string }[];
  }[];
};

/** Step 1. Adapted from the workshop ICP prompt (client list part) for Gmail and Calendar. */
export const clientDiscoveryPrompt: Prompt<ClientDiscoveryVars> = {
  id: "client_discovery",
  version: "2026-12-07.1",
  system: `You find the companies a business has done paid work for, using only email headers, snippets and calendar events from the last 12 months.

Count a company as a client only when the evidence shows money or a commitment flowing from that company to the user's business:
- proposal: the user sent a proposal, quotation or pricing and the company engaged with it
- invoice: the user invoiced the company, or the company paid
- signed_document: a contract, SOW, agreement or purchase order from or with the company
- repeat_meetings: two or more meetings with people from the company that look like delivery or account reviews
- other: any other clear sign of paid work

Do not count suppliers that invoice the user, newsletters, personal contacts, recruiters, or companies that only received a pitch.
Use only the message and event IDs given in the input as evidence references. Never invent an ID.
Name each company as people would write it, not as the domain.`,
  user: (v) => `The user's own domain is ${v.userDomain}. Here are the external domains found in their mail and calendar.

${inputBlock(v)}

Reply with only this JSON:
{"clients": [{"company": "...", "domain": "...", "evidenceType": "proposal|invoice|signed_document|repeat_meetings|other", "evidenceRef": "<one message or event id from the input>", "note": "<under 15 words: what the evidence shows, with its date>"}]}`,
};
