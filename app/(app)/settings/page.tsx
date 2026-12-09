import { eq } from "drizzle-orm";
import { requireUser } from "@/auth";
import { googleConnections } from "@/db/schema";
import { Button, Card, PageHeader, inputClass } from "@/components/ui";
import { deleteAllDataAction, disconnectGoogleAction, saveTimeZoneAction } from "./actions";

export default async function SettingsPage() {
  const { db, user } = await requireUser();
  const conn = await db.query.googleConnections.findFirst({
    where: eq(googleConnections.userId, user.id),
  });
  const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];

  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-6">
        <Card title="Time zone" description="The daily run and digest arrive at 9:00 AM in this time zone.">
          <form action={saveTimeZoneAction} className="flex gap-3">
            <select name="timeZone" defaultValue={user.timeZone} className={inputClass} aria-label="Time zone">
              {zones.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
            <Button type="submit" variant="secondary">Save</Button>
          </form>
        </Card>

        <Card
          title="Google connection"
          description={
            conn
              ? `Connected as ${conn.googleEmail ?? "your Google account"}. Scopes: ${conn.scopes}`
              : "Gmail and Calendar are not connected."
          }
        >
          {conn && (
            <form action={disconnectGoogleAction}>
              <Button type="submit" variant="secondary">Disconnect Google</Button>
            </form>
          )}
        </Card>

        <Card
          title="Delete all my data"
          description="Revokes Google access and permanently removes your workspace: ICP, voice, leads, drafts, feedback and history. This cannot be undone."
          className="border-red-200"
        >
          <form action={deleteAllDataAction} className="flex flex-wrap items-center gap-3">
            <label className="text-sm text-zinc-700" htmlFor="confirm">
              Type DELETE to confirm
            </label>
            <input id="confirm" name="confirm" required pattern="DELETE" className={`${inputClass} max-w-40`} />
            <Button type="submit" variant="danger">Delete all my data</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
