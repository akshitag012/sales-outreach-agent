/**
 * Where each lead sits on the page. What waits for the user, or will in a minute, comes first and the rest after it.
 * That order is made when the page opens or the user picks a list. In between nothing changes place, so a lead never
 * moves away from under the cursor while drafts and new leads come in.
 */
export type Place = { id: string; group: "found" | "first" | "rest" };

/** `fresh`: takes one of the places kept for what the search finds. Rows come newest first. */
export function arrange(was: Place[], rows: { id: string; first: boolean; fresh: boolean }[]): Place[] {
  const here = new Set(rows.map((r) => r.id));
  const kept = was.filter((p) => here.has(p.id));
  const known = new Set(kept.map((p) => p.id));
  const added = rows.filter((r) => !known.has(r.id));
  if (!added.length && kept.length === was.length) return was;
  const of = (group: Place["group"]) => kept.filter((p) => p.group === group);
  const place = (r: { id: string }, group: Place["group"]): Place => ({ id: r.id, group });
  return [
    // In the order they were found: the next one takes the empty place below them.
    ...of("found"),
    ...added.filter((r) => r.fresh && r.first).reverse().map((r) => place(r, "found")),
    ...of("first"),
    ...added.filter((r) => !r.fresh && r.first).map((r) => place(r, "first")),
    ...of("rest"),
    ...added.filter((r) => !r.first).map((r) => place(r, "rest")),
  ];
}
