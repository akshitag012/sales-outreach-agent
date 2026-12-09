import { requireUser } from "@/auth";
import { Card, PageHeader } from "@/components/ui";

export default async function Dashboard() {
  const { user } = await requireUser();
  return (
    <>
      <PageHeader
        title={`Welcome${user.name ? `, ${user.name}` : ""}`}
        description="Set up your workspace in a few steps, then find leads."
      />
      <Card title="Workspace">
        <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
          <dt className="text-zinc-500">Email</dt>
          <dd>{user.email}</dd>
          <dt className="text-zinc-500">Created</dt>
          <dd data-testid="workspace-created">{user.createdAt.toISOString().slice(0, 10)}</dd>
          <dt className="text-zinc-500">Time zone</dt>
          <dd>{user.timeZone}</dd>
        </dl>
      </Card>
    </>
  );
}
