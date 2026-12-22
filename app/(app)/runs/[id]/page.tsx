import { and, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { LeadsTable } from "@/components/leads-table";
import { localParts } from "@/lib/today";
import { Badge, Card, PageHeader } from "@/components/ui";
import { getRun } from "@/db/queries/scoped";
import { leads } from "@/db/schema";

const STATUS_TEXT = {
  queued: "Starting",
  running: "Researching",
  completed: "Finished",
  stopped_cost_cap: "Stopped at the cost cap",
  failed: "Failed",
} as const;

export default async function RunPage(props: PageProps<"/runs/[id]">) {
  const { id } = await props.params;
  const { db, user } = await requireUser();
  const run = await getRun(db, user.id, id);
  if (!run) notFound();
  const rows = await db.query.leads.findMany({
    where: and(eq(leads.userId, user.id), eq(leads.runId, run.id)),
    orderBy: desc(leads.createdAt),
  });
  const active = run.status === "queued" || run.status === "running";
  const pct = Math.round((run.leadsCompleted / run.leadTarget) * 100);
  return (
    <>
      {active && <AutoRefresh intervalMs={3000} />}
      <PageHeader
        title="Research run"
        description="Leads appear here one at a time as they are researched."
        actions={
          <div className="flex gap-4">
            <Link href="/drafts" className="text-sm underline">Review drafts</Link>
            <Link href="/leads" className="text-sm underline">All leads</Link>
          </div>
        }
      />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Badge tone={run.status === "completed" ? "green" : run.status === "failed" ? "red" : active ? "blue" : "amber"}>
            <span data-testid="run-status">{STATUS_TEXT[run.status]}</span>
          </Badge>
          <span data-testid="run-progress">
            {run.leadsCompleted} of {run.leadTarget} leads
          </span>
          <span className="text-zinc-500">Cost ${run.costUsd.toFixed(2)} of ${run.costCapUsd.toFixed(2)} cap</span>
        </div>
        <div className="mt-3 h-2 w-full rounded bg-zinc-100">
          <div className="h-2 rounded bg-zinc-900 transition-all" style={{ width: `${pct}%` }} />
        </div>
        {run.status === "stopped_cost_cap" && (
          <p className="mt-3 text-sm text-amber-700">
            The run stopped after {run.leadsCompleted} {run.leadsCompleted === 1 ? "lead" : "leads"} because the next one
            could have taken it past its ${run.costCapUsd.toFixed(2)} cap.
            {run.leadsCompleted > 0 && " The leads found so far are below."}
          </p>
        )}
        {run.status === "failed" && <p className="mt-3 text-sm text-red-700">{run.error}</p>}
        {run.status !== "failed" && run.leadsCompleted === 0 && run.error && (
          <p className="mt-3 text-sm text-amber-800" data-testid="run-no-leads">
            No leads found. Last reason: {run.error}
          </p>
        )}
      </Card>
      <Card>
        <LeadsTable rows={rows} today={localParts(new Date(), user.timeZone).date} />
      </Card>
    </>
  );
}
