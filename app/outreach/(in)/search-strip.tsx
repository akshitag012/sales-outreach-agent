import Link from "next/link";
import { OUTREACH_PROFILE } from "@/lib/roles";
import type { SearchView } from "@/lib/services/user-view";

const leads = (n: number) => `${n} ${n === 1 ? "lead" : "leads"}`;

type Strip = { title: string; text: string; busy: boolean; steps?: { done: number; of: number }; fix?: boolean };

/**
 * What the search is doing, or how it ended. It stays for a while after the end, so its going does not move the leads.
 * `visiting`: a client on their private link cannot start a search, so they only read what it found and never why it stopped.
 */
export function stripFor(s: SearchView | null, o: { latest: string | null; drafting: number; visiting: boolean }): Strip | null {
  if (!s) return null;
  const steps = { done: s.found, of: s.target };
  if (s.running) {
    return {
      title: `Finding leads: ${s.found} of ${s.target}`,
      text: o.latest
        ? `Found ${o.latest}. Now looking for the next one. Drafts are written while the search goes on.`
        : "Reading recent news about the kinds of company you look for. Each lead shows up here once its source is checked.",
      busy: true,
      steps,
    };
  }
  const writing = o.drafting > 0 ? `Writing drafts for ${leads(o.drafting)}. ` : "";
  if (o.visiting && !s.found) return null;
  if (s.why && !o.visiting) {
    return { title: s.found ? `Found ${s.found} of ${s.target} leads` : "The search found no new leads", text: `${writing}${s.why}`, busy: !!writing, fix: !s.broke };
  }
  return { title: `Found ${leads(s.found)}`, text: writing ? `${writing}You can already say which ones fit.` : "Open a lead to see why it was picked and to read its drafts.", busy: !!writing };
}

export function SearchStrip({ strip }: { strip: Strip }) {
  return (
    <section className="strip pad" role="status" data-testid="search-strip">
      <p className="strip-title">
        <strong className={strip.busy ? "busy" : undefined}>{strip.title}</strong>
        {strip.steps && (
          <span className="steps" aria-hidden="true">
            {Array.from({ length: strip.steps.of }, (_, i) => (
              <i key={i} className={i < strip.steps!.done ? "done" : undefined} />
            ))}
          </span>
        )}
      </p>
      <p className="strip-text">
        {strip.text}
        {strip.fix && (
          <>
            {" "}
            <Link href={OUTREACH_PROFILE}>Change who to look for</Link>
          </>
        )}
      </p>
    </section>
  );
}
