import type { DocumentView } from "@/lib/services/quick-setup";
import { RELATION_LABELS, type ClientRelation } from "@/lib/types";

/** Companies as small tags in the colour of how they stand to the user. The colour is also said in words. */
export function CompanyTags({ companies, most = 6 }: { companies: { name: string; relation: ClientRelation }[]; most?: number }) {
  if (!companies.length) return null;
  const more = companies.length - most;
  return (
    <ul className="qs-tags">
      {companies.slice(0, most).map((c) => (
        <li key={c.name} data-relation={c.relation} title={RELATION_LABELS[c.relation]}>
          {c.name}
          <span className="said">, {RELATION_LABELS[c.relation].toLowerCase()}</span>
        </li>
      ))}
      {more > 0 && <li className="qs-more">{more} more</li>}
    </ul>
  );
}

/** "Proposal to a hotel chain, 2 companies" */
export function foundLine(d: DocumentView) {
  const n = d.found?.companies.length ?? 0;
  const what = d.found?.what.replace(/\.$/, "") || "Read";
  return `${what}, ${n === 0 ? "no companies in it" : n === 1 ? "1 company" : `${n} companies`}`;
}
