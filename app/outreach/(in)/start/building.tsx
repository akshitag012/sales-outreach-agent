import type { SetupView } from "@/lib/services/quick-setup";
import type { BuildStep, ClientRelation } from "@/lib/types";
import { FileMark } from "./documents";
import { CompanyTags, foundLine } from "./found";
import { Icon } from "./icons";

const WAITING: BuildStep[] = [{ key: "start", label: "Getting everything together", state: "working", detail: null }];

/** The build, step by step, next to what it works from. The page asks for news while this shows. */
export function Building({ view, company, website, notes }: { view: SetupView; company: string; website: string; notes: string }) {
  const steps = view.progress.length ? view.progress : WAITING;
  const done = steps.filter((s) => s.state === "done" || s.state === "failed").length;
  const now = steps.find((s) => s.state === "working");
  const seen = new Map<string, { name: string; relation: ClientRelation }>();
  for (const d of view.documents) for (const c of d.found?.companies ?? []) if (!seen.has(c.name.toLowerCase())) seen.set(c.name.toLowerCase(), c);
  const files = view.documents.filter((d) => d.status !== "failed" && d.status !== "uploading");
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
      <div className="qs-build">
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
          {seen.size > 0 && (
            <div className="qs-sofar">
              <h2>{seen.size === 1 ? "1 company" : `${seen.size} companies`} in your documents so far</h2>
              <CompanyTags companies={[...seen.values()]} most={14} />
            </div>
          )}
        </div>
        <aside className="qs-from" aria-label="What we are using">
          <h2>What we are using</h2>
          <ul>
            {files.map((d) => (
              <li key={d.id} data-source="documents">
                <FileMark kind={d.kind} busy={d.status !== "read"} />
                <div>
                  <strong>{d.name}</strong>
                  <span>{d.status === "read" ? foundLine(d) : "Reading"}</span>
                </div>
              </li>
            ))}
            {notes.trim() && (
              <li data-source="notes">
                <span className="qs-tile">
                  <Icon name="pen" size={16} />
                </span>
                <div>
                  <strong>Your notes</strong>
                  <span className="qs-clip">{notes.trim()}</span>
                </div>
              </li>
            )}
            {website.trim() && (
              <li data-source="website">
                <span className="qs-tile">
                  <Icon name="globe" size={16} />
                </span>
                <div>
                  <strong>Website</strong>
                  <span>{website}</span>
                </div>
              </li>
            )}
            {view.useEmail && (
              <li data-source="email">
                <span className="qs-tile">
                  <Icon name="mail" size={16} />
                </span>
                <div>
                  <strong>Your email</strong>
                  <span>The last 12 months</span>
                </div>
              </li>
            )}
          </ul>
        </aside>
      </div>
    </main>
  );
}
