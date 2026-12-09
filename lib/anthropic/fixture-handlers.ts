/** Default fixture handlers, one per pipeline step. They stand in for the model in tests and demos. */
import { readInput } from "./index";
import { registerDefaultHandler } from "./fixture";
import type { ClientDiscoveryVars } from "@/prompts/client-discovery";
import type { IcpDraftVars } from "@/prompts/icp-draft";

const has = (s: string, words: string[]) => words.some((w) => s.toLowerCase().includes(w));
const titleCase = (domain: string) =>
  domain
    .split(".")[0]!
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

registerDefaultHandler("client_discovery", (req) => {
  const v = readInput<ClientDiscoveryVars>(req.user);
  const clients = [];
  for (const c of v.candidates) {
    const sentCommercial = c.messages.find(
      (m) => m.direction === "sent" && has(`${m.subject} ${m.snippet}`, ["invoice", "proposal", "contract", "agreement"]),
    );
    const receivedSigned = c.messages.find(
      (m) => m.direction === "received" && has(`${m.subject} ${m.snippet}`, ["signed", "purchase order", "sow", "approved"]),
    );
    const evidence = receivedSigned ?? sentCommercial;
    if (evidence) {
      const text = `${evidence.subject} ${evidence.snippet}`.toLowerCase();
      const type = has(text, ["purchase order", "signed", "sow", "agreement", "contract"])
        ? "signed_document"
        : has(text, ["invoice"])
          ? "invoice"
          : "proposal";
      clients.push({ company: titleCase(c.domain), domain: c.domain, evidenceType: type, evidenceRef: evidence.id, note: `${evidence.subject} (${evidence.date.slice(0, 10)})` });
    } else if (c.meetings.length >= 2) {
      clients.push({ company: titleCase(c.domain), domain: c.domain, evidenceType: "repeat_meetings", evidenceRef: c.meetings[0]!.id, note: `${c.meetings.length} meetings, latest ${c.meetings[0]!.date.slice(0, 10)}` });
    }
  }
  return { json: { clients } };
});

registerDefaultHandler("icp_draft", (req) => {
  const v = readInput<IcpDraftVars>(req.user);
  const first = v.clients[0];
  const cite = (i: number) => {
    const c = v.clients[i % v.clients.length]!;
    return { type: "client", ref: c.id, label: c.company };
  };
  const answer = v.answers[0];
  return {
    json: {
      sections: {
        whoWeSellTo: [
          { text: "Mid-size companies with 200 to 2,000 employees and an HR or learning budget", evidence: first ? cite(0) : { type: "guess" } },
          { text: "Education, health, retail and fintech sectors", evidence: v.clients.length > 1 ? cite(1) : { type: "guess" } },
        ],
        moreLikeThis: v.clients.slice(0, 50).map((c) => ({ text: c.company, domain: c.domain ?? undefined, evidence: { type: "client", ref: c.id, label: c.company } })),
        whyNowSignals: [
          { text: "Fast hiring or a recent funding round", evidence: first ? cite(0) : { type: "guess" } },
          { text: "An annual event or offsite in the next 3 months", evidence: { type: "guess" } },
        ],
        whoToContact: [
          { text: "Head of HR", title: "Head of HR", subPersona: "People leader", caresAbout: "Engagement and retention of new joiners", evidence: first ? cite(0) : { type: "guess" } },
          { text: "L&D Manager", title: "L&D Manager", subPersona: "Learning owner", caresAbout: "Participation and measurable outcomes", evidence: { type: "guess" } },
        ],
        exclusions: [
          answer
            ? { text: answer.answer, evidence: { type: "answer", ref: answer.id, label: "Your answer" } }
            : { text: "Companies under 50 employees", evidence: { type: "guess" } },
        ],
        fitScoreRule: [
          { text: "5: matches sector and size, with a why now signal in the last 90 days", evidence: { type: "guess" } },
          { text: "3: matches sector and size, no recent signal", evidence: { type: "guess" } },
          { text: "1: outside the sectors above or in an exclusion", evidence: { type: "guess" } },
        ],
      },
      gapQuestions:
        v.answers.length > 0
          ? []
          : [
              { id: "q1", section: "exclusions", question: "Which kinds of company enquired but never bought?" },
              { id: "q2", section: "whoWeSellTo", question: "What is a typical deal size?" },
              { id: "q3", section: "whoToContact", question: "Who usually signs off on the purchase?" },
            ],
    },
  };
});

registerDefaultHandler("voice_profile", (req) => {
  const v = readInput<{ examples: { subject?: string; body: string }[] }>(req.user);
  const words = v.examples.map((e) => e.body.split(/\s+/).filter(Boolean).length);
  const avg = Math.round(words.reduce((a, b) => a + b, 0) / Math.max(1, words.length));
  const firstLine = v.examples[0]?.body.split("\n")[0] ?? "Hi";
  return {
    json: {
      opening: `Greets by first name ("${firstLine.slice(0, 30)}"), then names something specific about the company.`,
      length: `About ${avg} words in 2 or 3 short paragraphs.`,
      tone: "Friendly and direct, no jargon.",
      ask: "Asks for a 15 minute call with a suggested week.",
      avoid: ["I hope this email finds you well", "Long introductions about us"],
    },
  };
});
