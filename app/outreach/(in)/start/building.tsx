import type { SetupView } from "@/lib/services/quick-setup";
import type { BuildStep, ClientRelation } from "@/lib/types";
import { CompanyTags } from "./found";
import { Icon } from "./icons";

const WAITING: BuildStep[] = [{ key: "start", label: "Getting everything together", state: "working", detail: null }];

/** The build, step by step, next to the companies found so far. The page asks for news while this shows. */
export function Building({ view, company }: { view: SetupView; company: string }) {
  const steps = view.progress.length ? view.progress : WAITING;
  const done = steps.filter((s) => s.state === "done" || s.state === "failed").length;
  const now = steps.find((s) => s.state === "working");
  const seen = new Map<string, { name: string; relation: ClientRelation }>();
  for (const d of view.documents) for (const c of d.found?.companies ?? []) if (!seen.has(c.name.toLowerCase())) seen.set(c.name.toLowerCase(), c);
  return (
    <main className="qs-page" data-testid="building">
      <div className="qs-head">
        <h1>Building the client list{company.trim() ? ` for ${company.trim()}` : ""}</h1>
        <p>You can leave this page. The list will be here when you come back.</p>
      </div>
      <div className="qs-track" aria-hidden="true">
        {steps.map((s) => (
          <i key={s.key} data-state={s.state} />
        ))}
      </div>
      <p className="said" role="status">
        {now ? `${now.label}. ` : ""}
        {done} of {steps.length} steps done.
      </p>
      <div className="qs-build" data-two={seen.size > 0}>
        <div className="qs-trail">
          <ol>
            {steps.map((s) => (
              <li key={s.key} data-state={s.state} data-testid="build-step">
                <span className="qs-pin">{s.state === "done" ? <Icon name="yes" size={12} /> : s.state === "failed" ? <Icon name="no" size={11} /> : null}</span>
                <div>
                  <h2>{s.label}</h2>
                  {s.detail && <p>{s.detail}</p>}
                </div>
              </li>
            ))}
          </ol>
        </div>
        {seen.size > 0 && (
          <aside className="qs-from">
            <h2>{seen.size === 1 ? "1 company" : `${seen.size} companies`} in the documents so far</h2>
            <CompanyTags companies={[...seen.values()]} most={24} />
          </aside>
        )}
      </div>
    </main>
  );
}
