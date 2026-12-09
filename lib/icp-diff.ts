import type { IcpLine, IcpSections } from "@/lib/types";

export const SECTION_KEYS = [
  "whoWeSellTo",
  "moreLikeThis",
  "whyNowSignals",
  "whoToContact",
  "exclusions",
  "fitScoreRule",
] as const satisfies readonly (keyof IcpSections)[];

/** Identifies a line by its section and content (not its evidence). */
export function lineKey(section: keyof IcpSections, line: IcpLine) {
  // JSONB reorders keys, so compare sorted entries.
  const fields = Object.entries(line)
    .filter(([f]) => f !== "evidence")
    .sort(([a], [b]) => a.localeCompare(b));
  return `${section}:${JSON.stringify(fields)}`;
}

export function lineKeys(s: IcpSections) {
  const keys = new Set<string>();
  for (const k of SECTION_KEYS) for (const l of s[k]) keys.add(lineKey(k, l));
  return keys;
}

/** What changed from `before` to `after`: keys of new or edited lines, and the lines that were dropped. */
export function diffSections(before: IcpSections, after: IcpSections) {
  const a = lineKeys(before);
  const b = lineKeys(after);
  const added = new Set([...b].filter((k) => !a.has(k)));
  const removed: { section: keyof IcpSections; line: IcpLine }[] = [];
  for (const k of SECTION_KEYS) for (const l of before[k]) if (!b.has(lineKey(k, l))) removed.push({ section: k, line: l });
  return { added, removed };
}
