import Link from "next/link";
import { requireUser } from "@/auth";
import { Button, Card, PageHeader } from "@/components/ui";
import { buildDigest } from "@/lib/services/tracking";
import { connectedEmail } from "@/lib/google/tokens";
import { answerDigestOfferAction, runDailyNowAction } from "./actions";
import { setupSteps } from "@/lib/services/setup";

export default async function Dashboard() {
  const { db, user } = await requireUser();
  const [steps, digest, gmail] = await Promise.all([setupSteps(db, user.id), buildDigest(db, user.id), connectedEmail(db, user.id)]);
  const next = steps.find((s) => !s.done);
  return (
    <>
      <PageHeader
        title={`Welcome${user.name ? `, ${user.name}` : ""}`}
        description={next ? "Set up your workspace one step at a time, then find leads." : "Your workspace is set up."}
      />
      {next && (
        <div className="mb-6 rounded-lg border border-zinc-200 bg-white p-6" data-testid="setup-next-card">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
            Step {steps.indexOf(next) + 1} of {steps.length}
          </p>
          <p className="mt-1 text-lg font-semibold text-zinc-900">{next.label}</p>
          <p className="mt-1 text-sm text-zinc-600">{next.why}</p>
          <Link
            href={next.href}
            className="mt-4 inline-block rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700"
          >
            {steps.some((s) => s.done) ? "Continue setup" : "Start setup"} →
          </Link>
        </div>
      )}
      {gmail && !user.digestEmailOffered && (
        <div className="mb-6 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950" data-testid="digest-offer">
          <p className="font-medium">Get this summary by email each morning?</p>
          <p className="mt-1">
            At 9:00 AM, when there is something to report, the app emails it from your Gmail to {gmail} and nobody else. You can turn it off
            any time in Settings.
          </p>
          <form action={answerDigestOfferAction} className="mt-3 flex gap-3">
            <Button type="submit" name="answer" value="yes">Yes, email me</Button>
            <Button type="submit" name="answer" value="no" variant="secondary">No thanks</Button>
          </form>
        </div>
      )}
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
          description={`Every morning at 9:00 AM (${user.timeZone}) the app checks Gmail and drafts the follow ups that are due. This is your summary${user.digestEmailEnabled ? ", also emailed to you" : ""}.`}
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
          <DigestList title="Follow ups due" testId="list-follow-ups" items={digest.followUpsDue.map((f) => `${f.company}: follow up ${f.stepNumber}`)} />
          <DigestList title="Replies since yesterday" testId="list-replies" items={digest.replies.map((r) => r.company)} />
          <DigestList
            title="Out of office, follow ups paused"
            testId="list-out-of-office"
            items={digest.outOfOffice.map((l) => `${l.company}: ${l.stated ? "back" : "no return date, waiting until"} ${l.until}`)}
          />
          <DigestList
            title="Drafts awaiting approval"
            testId="list-awaiting"
            items={digest.awaitingApproval.map(
              (a) => `${a.company}: ${a.stepNumber === 0 ? "first outreach" : `follow up ${a.stepNumber}`} (${a.channel === "email" ? "email" : "LinkedIn"})`,
            )}
            max={5}
          />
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

function DigestList({ title, items, testId, max = 10 }: { title: string; items: string[]; testId: string; max?: number }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3 text-sm" data-testid={testId}>
      <p className="font-medium text-zinc-800">{title}</p>
      <ul className="mt-1 list-disc pl-5 text-zinc-600">
        {items.slice(0, max).map((i, n) => (
          <li key={n}>{i}</li>
        ))}
      </ul>
      {items.length > max && (
        <Link href="/drafts" className="text-xs underline">
          and {items.length - max} more
        </Link>
      )}
    </div>
  );
}
