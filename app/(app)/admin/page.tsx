import { notFound } from "next/navigation";
import { requireUser } from "@/auth";
import { Card, PageHeader } from "@/components/ui";
import { allUserMetrics, isAdmin } from "@/lib/services/admin";

const pct = (n: number | null) => (n === null ? "-" : `${Math.round(n * 100)}%`);
const usd = (n: number | null) => (n === null ? "-" : `$${n.toFixed(3)}`);

export default async function AdminPage() {
  const { db, user } = await requireUser();
  if (!isAdmin(user.email)) notFound();
  const rows = await allUserMetrics(db);
  return (
    <>
      <PageHeader title="Pilot metrics" description="Per user, from the app's own tables. Visible only to emails in ADMIN_EMAILS." />
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm" data-testid="admin-table">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs uppercase text-zinc-500">
                <th className="py-2 pr-3">User</th>
                <th className="pr-3">Minutes to first approved draft</th>
                <th className="pr-3">Approved without edits</th>
                <th className="pr-3">Leads rejected</th>
                <th className="pr-3">Replies per contacted lead</th>
                <th className="pr-3">Cost per lead</th>
                <th className="pr-3">Cost per approved draft</th>
                <th>Total cost</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.email} className="border-b border-zinc-100 align-top" data-testid="admin-row">
                  <td className="py-2 pr-3">
                    <div className="font-medium">{r.email}</div>
                    <div className="text-xs text-zinc-500">Joined {r.signedUpAt.toISOString().slice(0, 10)}</div>
                  </td>
                  <td className="pr-3">{r.minutesToFirstApproval ?? "-"}</td>
                  <td className="pr-3">
                    {pct(r.shareApprovedWithoutEdits)} <span className="text-xs text-zinc-500">({r.approvedWithoutEdits} of {r.approved})</span>
                  </td>
                  <td className="pr-3">
                    {r.rejected} of {r.leads}
                    {r.rejectionReasons.map((x) => (
                      <div key={x} className="text-xs text-zinc-500">{x}</div>
                    ))}
                  </td>
                  <td className="pr-3">
                    {pct(r.repliesPerSent)} <span className="text-xs text-zinc-500">({r.replies} of {r.leadsContacted})</span>
                  </td>
                  <td className="pr-3">{usd(r.costPerLead)}</td>
                  <td className="pr-3">{usd(r.costPerApprovedDraft)}</td>
                  <td>{usd(r.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
