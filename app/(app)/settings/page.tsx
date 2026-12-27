import { eq } from "drizzle-orm";
import { requireUser } from "@/auth";
import { googleConnections } from "@/db/schema";
import { Button, Card, PageHeader, inputClass } from "@/components/ui";
import {
  deleteAllDataAction,
  disconnectGoogleAction,
  saveEnrichmentAction,
  saveDailyRunAction,
  saveDigestEmailAction,
  saveLeadTargetAction,
  saveSenderAction,
  saveTimeZoneAction,
} from "./actions";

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
        <Card
          title="Your name and signature"
          description="Every draft signs off with this: your full signature on emails, your first name on LinkedIn. Filled in from your Google account when you connect, if it has a name."
        >
          <form id="sender" action={saveSenderAction} className="flex flex-col gap-3" data-testid="sender-form">
            <input name="name" required maxLength={80} defaultValue={user.name ?? ""} placeholder="Your name" className={inputClass} aria-label="Your name" />
            <textarea
              name="signature"
              rows={3}
              maxLength={300}
              defaultValue={user.signature ?? ""}
              placeholder={"Signature for emails (optional), for example:\nAnanya Rao\nCorporate Partnerships"}
              className={inputClass}
              aria-label="Email signature"
            />
            <div>
              <Button type="submit" variant="secondary">Save</Button>
            </div>
          </form>
        </Card>

        <Card title="Time zone" description="The daily run happens at 9:00 AM in this time zone.">
          <form action={saveTimeZoneAction} className="flex gap-3">
            <select name="timeZone" defaultValue={user.timeZone} className={inputClass} aria-label="Time zone">
              {zones.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
            <Button type="submit" variant="secondary">Save</Button>
          </form>
        </Card>

        <Card title="Leads per run" description="Each research run finds this many leads, from 5 to 25.">
          <form action={saveLeadTargetAction} className="flex gap-3">
            <input name="leadTarget" type="number" min={5} max={25} defaultValue={user.leadTarget} className={`${inputClass} max-w-28`} aria-label="Leads per run" />
            <Button type="submit" variant="secondary">Save</Button>
          </form>
        </Card>

        <Card
          title="Every morning"
          description="At 9:00 AM the app checks Gmail for sent emails and replies, drafts the follow ups that are due and updates the summary on your home page. Turn this on to also find new leads every weekday morning, Monday to Friday."
        >
          <form action={saveDailyRunAction} className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="dailyRun" defaultChecked={user.dailyRunEnabled} />
              Find {user.leadTarget} new leads every weekday morning
            </label>
            <Button type="submit" variant="secondary">Save</Button>
          </form>
        </Card>

        {conn?.googleEmail && (
          <Card
            title="Email me my daily digest"
            description={`Each morning at 9:00 AM, if there is something to report, the app emails the summary from your Gmail to ${conn.googleEmail} and nobody else. It uses the Gmail permission you already gave. Off unless you turn it on.`}
          >
            <form action={saveDigestEmailAction} className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="digestEmail" defaultChecked={user.digestEmailEnabled} aria-label="Email me my daily digest" />
                Email me my daily digest
              </label>
              <Button type="submit" variant="secondary">Save</Button>
            </form>
          </Card>
        )}

        <Card
          title="Email lookup"
          description={
            user.enrichmentProvider
              ? `Using your ${user.enrichmentProvider === "apollo" ? "Apollo" : "Hunter"} key. Each email found uses your credits.`
              : "Add your own Apollo or Hunter API key to look up work emails. Without one, only emails printed on public pages are used. Addresses are never guessed."
          }
        >
          <form action={saveEnrichmentAction} className="flex flex-wrap gap-3">
            <select name="provider" defaultValue={user.enrichmentProvider ?? "none"} className={`${inputClass} max-w-40`} aria-label="Email lookup provider">
              <option value="none">None</option>
              <option value="apollo">Apollo</option>
              <option value="hunter">Hunter</option>
            </select>
            <input name="apiKey" type="password" autoComplete="off" placeholder={user.enrichmentKeyEnc ? "Key saved. Paste to replace." : "API key"} className={`${inputClass} max-w-xs`} aria-label="Email lookup API key" />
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
