import type { SetupView } from "@/lib/services/quick-setup";
import { NOT_KNOWN, type ContactLine, type EvidenceRef, type IcpLine } from "@/lib/types";

/** The part of the profile being edited in the browser. `key` tells lines apart while they change. */
export type Line = { key: string; text: string; evidence: EvidenceRef };
export type Contact = { key: string; title: string; caresAbout: string; subPersona: string; evidence: EvidenceRef };
export type LineSection = "whoWeSellTo" | "whyNowSignals" | "exclusions";
export type Edits = Record<LineSection, Line[]> & { whoToContact: Contact[]; offer: string; senderName: string };

/** What the user wrote or confirmed themselves is no longer a guess, and no longer only what a document says. */
export const BY_USER: EvidenceRef = { type: "answer", label: "Added by you" };

export function editsFrom(view: SetupView): Edits {
  const s = view.profile?.sections;
  const lines = (section: LineSection) => (s?.[section] ?? []).map((l, i): Line => ({ key: `${section}${i}`, text: l.text, evidence: l.evidence }));
  return {
    whoWeSellTo: lines("whoWeSellTo"),
    whyNowSignals: lines("whyNowSignals"),
    exclusions: lines("exclusions"),
    whoToContact: (s?.whoToContact ?? []).map((c, i) => ({ key: `contact${i}`, title: c.title, caresAbout: c.caresAbout === NOT_KNOWN ? "" : c.caresAbout, subPersona: c.subPersona, evidence: c.evidence })),
    offer: view.offer ?? "",
    senderName: view.senderName ?? "",
  };
}

/** What is sent to be saved: without the lines left empty. */
export function toSave(e: Edits) {
  const lines = (section: LineSection): IcpLine[] => e[section].filter((l) => l.text.trim()).map((l) => ({ text: l.text.trim(), evidence: l.evidence }));
  return {
    whoWeSellTo: lines("whoWeSellTo"),
    whyNowSignals: lines("whyNowSignals"),
    exclusions: lines("exclusions"),
    whoToContact: e.whoToContact
      .filter((c) => c.title.trim() || c.caresAbout.trim())
      .map((c): ContactLine => ({ title: c.title.trim(), caresAbout: c.caresAbout.trim(), subPersona: c.subPersona.trim() || c.title.trim(), text: c.title.trim(), evidence: c.evidence })),
    offer: e.offer.trim(),
    senderName: e.senderName.trim(),
  };
}

/** The same content always gives the same text, whatever order the database returns its keys in. */
export function stamp(e: Edits): string {
  const s = toSave(e);
  const evidence = (v: EvidenceRef) => [v.type, v.ref ?? "", v.label ?? ""];
  const lines = (l: IcpLine[]) => l.map((x) => [x.text, evidence(x.evidence)]);
  return JSON.stringify([
    lines(s.whoWeSellTo),
    lines(s.whyNowSignals),
    lines(s.exclusions),
    s.whoToContact.map((c) => [c.title, c.caresAbout, c.subPersona, evidence(c.evidence)]),
    s.offer,
    s.senderName,
  ]);
}

/** What is missing before the profile can be saved, in words the user can act on. */
export function missing(e: Edits): string | null {
  const s = toSave(e);
  if (!s.whoWeSellTo.length) return "Add at least one kind of company to look for.";
  if (!s.whoToContact.length) return "Add at least one job title to contact.";
  const untitled = s.whoToContact.find((c) => !c.title);
  if (untitled) return "One person to contact has no job title. Write one or remove the line.";
  const bare = s.whoToContact.find((c) => !c.caresAbout);
  if (bare) return `Say in a few words what a ${bare.title} cares about, or remove the line.`;
  return null;
}
