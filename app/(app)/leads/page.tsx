import Link from "next/link";
import { requireUser } from "@/auth";
import { LeadsTable } from "@/components/leads-table";
import { localParts } from "@/lib/today";
import { Badge, Button, Card, PageHeader } from "@/components/ui";
import { getCurrentIcp, listLeads } from "@/db/queries/scoped";
import { RUNS_PER_DAY, listRuns, runsToday } from "@/lib/services/research";
import { sheetState } from "@/lib/services/sheet-export";
import { exportSheetAction, startRunAction } from "./actions";

export default async function LeadsPage(props: PageProps<"/leads">) {
  const { db, user } = await requireUser();
  const params = await props.searchParams;
  const [rows, runs, today, icp, sheet] = await Promise.all([
    listLeads(db, user.id),
    listRuns(db, user.id),
    runsToday(db, user.id),
    getCurrentIcp(db, user.id),
    sheetState(db, user.id),
  ]);
  const left = Math.max(0, RUNS_PER_DAY - today);
  return (
    <>
      <PageHeader
        title="Leads"
        description={`Each run researches ${user.leadTarget} leads that fit your ICP, with a source for every reason.`}
        actions={
          <div className="flex items-center gap-3">
            <a href="/api/leads/export" className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm">
              Export CSV
            </a>
            {sheet.allowed ? (
              <form action={exportSheetAction}>
                <Button type="submit" variant="secondary">{sheet.url ? "Update my Google Sheet" : "Export to my Google Sheet"}</Button>
              </form>
            ) : (
              <a
                href="/api/google/connect?for=sheet"
                title="Google asks for permission first. The app can only open the sheet it creates, not your other files."
                className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm"
              >
                Export to my Google Sheet
              </a>
            )}
            <form action={startRunAction}>
              <Button type="submit" disabled={!icp || left === 0}>
                Find leads
              </Button>
            </form>
          </div>
        }
      />
      {typeof params.error === "string" && (
        <p className="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-800">{params.error}</p>
      )}
      {sheet.url && (
        <p className={params.sheet === "done" ? "mb-4 rounded-md bg-green-50 p-3 text-sm text-green-800" : "mb-4 text-xs text-zinc-500"} data-testid="sheet-link">
          {params.sheet === "done" && "Your leads are in your Google Sheet. "}
          <a href={sheet.url} target="_blank" rel="noreferrer" className="underline">Open my Google Sheet</a>. Each update replaces its Leads tab, so keep your own notes in another tab.
        </p>
      )}
      {!icp && (
        <p className="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          Save your <Link href="/icp" className="underline">ICP</Link> before finding leads.
        </p>
      )}
      <p className="mb-4 text-xs text-zinc-500">
        {left} of {RUNS_PER_DAY} runs left today.
      </p>
      {runs.length > 0 && (
        <Card title="Recent runs" className="mb-6">
          <ul className="flex flex-col gap-1 text-sm">
            {runs.slice(0, 5).map((r) => (
              <li key={r.id} className="flex items-center gap-3">
                <Link href={`/runs/${r.id}`} className="underline">
                  {r.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                </Link>
                <Badge>{r.status.replace(/_/g, " ")}</Badge>
                <span className="text-zinc-500">
                  {r.leadsCompleted}/{r.leadTarget} leads · ${r.costUsd.toFixed(2)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <LeadsTable rows={rows} today={localParts(new Date(), user.timeZone).date} />
      </Card>
    </>
  );
}
