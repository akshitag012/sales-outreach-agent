import Link from "next/link";
import { requireUser } from "@/auth";
import { Card, PageHeader } from "@/components/ui";
import { setupSteps } from "@/lib/services/setup";

export default async function Dashboard() {
  const { db, user } = await requireUser();
  const steps = await setupSteps(db, user.id);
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
