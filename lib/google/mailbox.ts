/**
 * Fixture Gmail and Calendar data in the shapes the live client returns.
 * Scenarios are picked from the connected user's email address:
 *   empty...@  no clients, no outreach (questionnaire path)
 *   few...@    3 clients and 3 replied outreach emails (paste examples path)
 *   portea...@    a home healthcare company's B2B clients (see sample-businesses.ts)
 *   coaching...@  an AI coaching and workshop business's clients (see sample-businesses.ts)
 *   anything   8 client threads, noise, and 12 replied outreach emails
 */
import type { CalendarEvent, MessageFull } from "./types";
import { SAMPLE_BUSINESSES, type SampleBusiness } from "./sample-businesses";

export type Scenario = "default" | "empty" | "few" | "portea" | "coaching";

export type Mailbox = {
  userEmail: string;
  messages: MessageFull[];
  events: CalendarEvent[];
  drafts: Map<string, { messageId: string; threadId: string; message: MessageFull }>;
};

export function scenarioFor(email: string): Scenario {
  const local = email.split("@")[0]!.toLowerCase();
  if (local.startsWith("empty")) return "empty";
  if (local.startsWith("few")) return "few";
  if (local.startsWith("portea")) return "portea";
  if (local.startsWith("coaching")) return "coaching";
  return "default";
}

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

let seq = 0;
function msg(
  p: Partial<MessageFull> & Pick<MessageFull, "from" | "to" | "subject" | "snippet" | "date">,
): MessageFull {
  seq += 1;
  const id = p.id ?? `m${seq.toString(16).padStart(6, "0")}`;
  return {
    id,
    threadId: p.threadId ?? `t${id.slice(1)}`,
    cc: [],
    labelIds: [],
    body: p.snippet,
    rfcMessageId: `<${id}@mail.example>`,
    ...p,
  } as MessageFull;
}

const CLIENTS = [
  { company: "Northwind Logistics", domain: "northwind.io", contact: "priya@northwind.io", kind: "invoice" },
  { company: "Brightpath Learning", domain: "brightpath.edu.in", contact: "arjun@brightpath.edu.in", kind: "proposal" },
  { company: "Kestrel Health", domain: "kestrelhealth.com", contact: "meera@kestrelhealth.com", kind: "sow" },
  { company: "Lumen Retail", domain: "lumenretail.in", contact: "rahul@lumenretail.in", kind: "po" },
  { company: "Orbit Fintech", domain: "orbitfin.com", contact: "sana@orbitfin.com", kind: "meetings+invoice" },
  { company: "Tidewater Foods", domain: "tidewaterfoods.com", contact: "dev@tidewaterfoods.com", kind: "contract" },
  { company: "Cobalt Analytics", domain: "cobaltanalytics.ai", contact: "nina@cobaltanalytics.ai", kind: "proposal+invoice" },
  { company: "Saffron Hotels", domain: "saffronhotels.com", contact: "kabir@saffronhotels.com", kind: "meetings" },
] as const;

const PROSPECTS = [
  ["Asha", "Fernhill Schools", "fernhill.edu"],
  ["Vikram", "Quanta Labs", "quantalabs.io"],
  ["Leela", "Monsoon Media", "monsoonmedia.in"],
  ["Rohan", "Pinecrest Bank", "pinecrestbank.com"],
  ["Tara", "Gully Foods", "gullyfoods.in"],
  ["Imran", "Helix Bio", "helixbio.com"],
  ["Zoya", "Atlas Freight", "atlasfreight.co"],
  ["Karan", "Nimbus Cloud", "nimbuscloud.dev"],
  ["Divya", "Sitara Jewels", "sitarajewels.in"],
  ["Neel", "Ember Energy", "emberenergy.com"],
  ["Ritu", "Coral Clinics", "coralclinics.in"],
  ["Sahil", "Vector Games", "vectorgames.gg"],
] as const;

function clientThreads(me: string, clients: readonly (typeof CLIENTS)[number][]) {
  const messages: MessageFull[] = [];
  const events: CalendarEvent[] = [];
  clients.forEach((c, i) => {
    const d = 40 + i * 30;
    if (c.kind.includes("invoice")) {
      messages.push(
        msg({ from: me, to: [c.contact], subject: `Invoice INV-${210 + i} for ${c.company}`, snippet: `Please find attached invoice INV-${210 + i} for the March engagement.`, date: ago(d) }),
      );
    }
    if (c.kind.includes("proposal")) {
      const m = msg({ from: me, to: [c.contact], subject: `Proposal: engagement programme for ${c.company}`, snippet: "Attached is our proposal with scope, timeline and fees.", date: ago(d + 10) });
      messages.push(m, msg({ from: c.contact, to: [me], threadId: m.threadId, subject: `Re: Proposal: engagement programme for ${c.company}`, snippet: "Approved. Signed copy attached, let's start next month.", date: ago(d + 7) }));
    }
    if (c.kind === "sow") {
      messages.push(msg({ from: c.contact, to: [me], subject: "Signed SOW attached", snippet: "Statement of work signed by our CFO. Looking forward to kickoff.", date: ago(d) }));
    }
    if (c.kind === "po") {
      messages.push(msg({ from: c.contact, to: [me], subject: "Purchase order PO-7781", snippet: "Raising purchase order PO-7781 for the workshop series.", date: ago(d) }));
    }
    if (c.kind === "contract") {
      messages.push(msg({ from: me, to: [c.contact], subject: "Contract for signature", snippet: "Sharing the services agreement via DocuSign for signature.", date: ago(d + 3) }));
      messages.push(msg({ from: c.contact, to: [me], subject: "Signed agreement", snippet: "Signed and returned the services agreement.", date: ago(d) }));
    }
    if (c.kind.includes("meetings")) {
      for (let k = 0; k < 3 + (i % 2); k++) {
        events.push({
          id: `ev-${c.domain}-${k}`,
          summary: `${c.company} monthly review`,
          start: ago(d - k * 25),
          htmlLink: `https://calendar.google.com/calendar/event?eid=ev-${c.domain}-${k}`,
          attendees: [me, c.contact],
          organizer: me,
        });
      }
    }
  });
  return { messages, events };
}

function outreach(me: string, count: number) {
  const messages: MessageFull[] = [];
  PROSPECTS.slice(0, count).forEach(([name, company, domain], i) => {
    const to = `${name.toLowerCase()}@${domain}`;
    const first = msg({
      from: me,
      to: [to],
      subject: `${company} and new joiner engagement`,
      snippet: `Hi ${name}, saw ${company} is hiring fast.`,
      body: `Hi ${name},\n\nSaw ${company} is hiring fast this quarter. We run a 45 minute quiz for new joiners that gets teams talking in week one.\n\nI'd love to do a 20 minute call to understand where you are and find ways to work together.\n\nThanks,\nSam`,
      date: ago(20 + i * 9),
    });
    messages.push(first);
    messages.push(
      msg({ from: to, to: [me], threadId: first.threadId, subject: `Re: ${first.subject}`, snippet: "Sounds interesting, Tuesday works.", date: ago(19 + i * 9) }),
    );
  });
  // An outreach email that never got a reply: must not count as a voice example.
  messages.push(
    msg({ from: me, to: ["ceo@silentco.com"], subject: "Quick idea for SilentCo", snippet: "Hi, a quick idea.", date: ago(15) }),
  );
  return messages;
}

function noise(me: string) {
  return [
    msg({ from: "billing@notion.so", to: [me], subject: "Your Notion invoice", snippet: "Invoice for your Notion Plus subscription.", date: ago(12) }),
    msg({ from: "news@substack.com", to: [me], subject: "This week in B2B", snippet: "How to write a proposal that wins.", date: ago(5) }),
    msg({ from: "friend@gmail.com", to: [me], subject: "Dinner?", snippet: "Free on Friday?", date: ago(3) }),
  ];
}

function businessMailbox(me: string, b: SampleBusiness) {
  const messages: MessageFull[] = [];
  const events: CalendarEvent[] = [];
  for (const c of b.clients) {
    const them = `${c.contact.name} <${c.contact.email}>`;
    for (const t of c.threads) {
      let threadId: string | undefined;
      t.messages.forEach((m, i) => {
        const out = m.from === "me";
        const made = msg({
          from: out ? me : them,
          to: [out ? c.contact.email : me],
          threadId,
          subject: i === 0 ? t.subject : `Re: ${t.subject}`,
          snippet: m.body.replace(/\s+/g, " ").slice(0, 140),
          body: m.body,
          date: ago(m.daysAgo),
        });
        threadId ??= made.threadId;
        messages.push(made);
      });
    }
    if (c.meetings) {
      for (let k = 0; k < c.meetings.count; k++) {
        const id = `ev-${c.domain}-${k}`;
        events.push({
          id,
          summary: c.meetings.title,
          start: ago(c.meetings.firstDaysAgo - k * 30),
          htmlLink: `https://calendar.google.com/calendar/event?eid=${id}`,
          attendees: [me, c.contact.email],
          organizer: me,
        });
      }
    }
  }
  for (const o of b.outreach) {
    const to = `${o.name.toLowerCase().replace(/[^a-z]/g, "")}@${o.domain}`;
    const first = msg({ from: me, to: [to], subject: o.subject, snippet: o.body.replace(/\s+/g, " ").slice(0, 140), body: o.body, date: ago(o.daysAgo) });
    messages.push(
      first,
      msg({ from: `${o.name} <${to}>`, to: [me], threadId: first.threadId, subject: `Re: ${o.subject}`, snippet: o.reply, body: o.reply, date: ago(o.daysAgo - 1) }),
    );
  }
  return { messages: [...messages, ...noise(me)], events };
}

export function buildMailbox(userEmail: string): Mailbox {
  const me = userEmail.toLowerCase();
  const scenario = scenarioFor(me);
  let messages: MessageFull[] = [];
  let events: CalendarEvent[] = [];
  if (scenario === "portea" || scenario === "coaching") {
    ({ messages, events } = businessMailbox(me, SAMPLE_BUSINESSES[scenario]));
  } else if (scenario === "default") {
    const c = clientThreads(me, CLIENTS);
    messages = [...c.messages, ...outreach(me, 12), ...noise(me)];
    events = c.events;
  } else if (scenario === "few") {
    const c = clientThreads(me, CLIENTS.slice(0, 3));
    messages = [...c.messages, ...outreach(me, 3), ...noise(me)];
    events = c.events;
  } else {
    messages = noise(me);
  }
  return { userEmail: me, messages, events, drafts: new Map() };
}

/** Minimal Gmail query matcher for fixtures: in:sent, in:inbox, newer_than:Nd/m/y, from:, to:, OR'd words. */
export function matchesQuery(m: MessageFull, query: string, me: string): boolean {
  let q = query;
  const fromMe = m.from.toLowerCase().includes(me);
  const take = (re: RegExp) => {
    const out: string[] = [];
    q = q.replace(re, (_all, v: string) => {
      out.push(v);
      return " ";
    });
    return out;
  };
  for (const box of take(/\bin:(\w+)/g)) {
    if (box === "sent" && !fromMe) return false;
    if (box === "inbox" && fromMe) return false;
  }
  for (const v of take(/\bnewer_than:(\d+[dmy])/g)) {
    const n = Number(v.slice(0, -1));
    const days = v.endsWith("d") ? n : v.endsWith("m") ? n * 31 : n * 366;
    if (Date.parse(m.date) < Date.now() - days * DAY) return false;
  }
  for (const v of take(/\bfrom:(\S+)/g)) if (!m.from.toLowerCase().includes(v.toLowerCase())) return false;
  for (const v of take(/\bto:(\S+)/g)) if (!m.to.join(",").toLowerCase().includes(v.toLowerCase())) return false;
  const words = [...q.matchAll(/"([^"]+)"|([^\s()]+)/g)]
    .map((x) => (x[1] ?? x[2] ?? "").toLowerCase())
    .filter((w) => w && w !== "or" && !w.startsWith("-"));
  if (words.length === 0) return true;
  const hay = `${m.subject} ${m.snippet}`.toLowerCase();
  return words.some((w) => hay.includes(w));
}
