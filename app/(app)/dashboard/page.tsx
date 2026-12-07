import Link from "next/link";
import { requireUser } from "@/auth";
import { Button, Card, PageHeader } from "@/components/ui";
import { buildDigest } from "@/lib/services/tracking";
import { runDailyNowAction } from "./actions";
import { setupSteps } from "@/lib/services/setup";

export default async function Dashboard() {
  const { db, user } = await requireUser();
  const [steps, digest] = await Promise.all([setupSteps(db, user.id), buildDigest(db, user.id)]);
  const next = steps.find((s) => !s.done);
  return (
    <>
      <PageHeader
        title={`Welcome${user.name ? `, ${user.name}` : ""}`}
        description="Set up your workspace in a few steps, then find leads."
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Setup">
          <ol className="flex flex-col gap-2 text-sm" data-testid="setup-steps">
            {steps.map((s, i) => (
              <li key={s.key} className="flex items-center gap-3">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${s.done ? "bg-green-600 text-white" : "bg-zinc-200 text-zinc-700"}`}
                >
                  {s.done ? "✓" : i + 1}
                </span>
                <Link href={s.href} className={s === next ? "font-medium underline" : "text-zinc-700"}>
                  {s.label}
                </Link>
              </li>
            ))}
          </ol>
        </Card>
        <Card
          title="Today"
          description={`Every morning at 9:00 AM (${user.timeZone}) the app checks Gmail, drafts due follow ups and emails you this summary.`}
        >
          <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm" data-testid="today">
            <dt>
              <Link href="/drafts" className="underline">Drafts awaiting approval</Link>
            </dt>
            <dd data-testid="count-awaiting">{digest.awaitingApproval.length}</dd>
            <dt>Follow ups due</dt>
            <dd data-testid="count-follow-ups">{digest.followUpsDue.length}</dd>
            <dt>Replies since yesterday</dt>
            <dd data-testid="count-replies">{digest.replies.length}</dd>
          </dl>
          <form action={runDailyNowAction} className="mt-4">
            <Button type="submit" variant="secondary">Check Gmail now</Button>
          </form>
          {user.lastDailyAt && (
            <p className="mt-2 text-xs text-zinc-500">Last checked {user.lastDailyAt.toISOString().slice(0, 16).replace("T", " ")} UTC</p>
          )}
        </Card>
        <Card title="Workspace">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-zinc-500">Email</dt>
            <dd>{user.email}</dd>
            <dt className="text-zinc-500">Created</dt>
            <dd data-testid="workspace-created">{user.createdAt.toISOString().slice(0, 10)}</dd>
            <dt className="text-zinc-500">Time zone</dt>
            <dd>{user.timeZone}</dd>
          </dl>
        </Card>
      </div>
    </>
  );
}
