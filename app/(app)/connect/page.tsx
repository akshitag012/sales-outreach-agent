import Link from "next/link";
import { requireUser } from "@/auth";
import { Card, PageHeader } from "@/components/ui";
import { gmailSimulated } from "@/lib/google/mode";
import { isConnected } from "@/lib/google/tokens";

export default async function ConnectPage(props: PageProps<"/connect">) {
  const { db, user } = await requireUser();
  const params = await props.searchParams;
  const connected = await isConnected(db, user.id);
  return (
    <>
      <PageHeader
        title="Connect Gmail and Calendar"
        description="The app drafts your ICP, voice and outreach from your own mail and meetings. Here is exactly what that involves."
      />
      {params.error && (
        <p className="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-800">
          Google did not complete the connection. Please try again.
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <Card title="What we read">
          <ul className="list-disc space-y-2 pl-4 text-sm text-zinc-700">
            <li>Gmail subject lines, senders and short snippets from the last 12 months, to find companies you have done paid work for.</li>
            <li>Your sent first outreach emails from the last 6 months, so you can pick examples of your voice.</li>
            <li>Whether drafts you approved were sent and whether the lead replied. If a lead&apos;s reply is an automatic out of office message, its text, to find the return date.</li>
            <li>Calendar events from the last 12 months, to spot repeat client meetings and earlier contact with a lead.</li>
          </ul>
        </Card>
        <Card title="What we store">
          <ul className="list-disc space-y-2 pl-4 text-sm text-zinc-700">
            <li>Company names, the type of evidence and the ID of the message or event.</li>
            <li>Only the example emails you choose to keep. No other email bodies.</li>
            <li>Your ICP, leads, drafts and feedback.</li>
            <li>Google tokens, encrypted. Delete everything any time in Settings.</li>
          </ul>
        </Card>
        <Card title="What we never do">
          <ul className="list-disc space-y-2 pl-4 text-sm text-zinc-700">
            <li>Send email. Approved emails become drafts in your Gmail; you press Send.</li>
            <li>Change or delete anything in your mailbox or calendar.</li>
            <li>Automate or load LinkedIn.</li>
          </ul>
        </Card>
      </div>
      <div className="mt-6 flex items-center gap-4">
        {connected ? (
          <>
            {gmailSimulated() ? (
              <span className="text-sm text-amber-800">Simulated Gmail and Calendar are connected. This is sample data, not your account.</span>
            ) : (
              <span className="text-sm text-green-700">Gmail and Calendar are connected.</span>
            )}
            <Link href="/icp" className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white">
              Continue to ICP
            </Link>
          </>
        ) : (
          <a href="/api/google/connect" className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white">
            Connect Gmail and Calendar
          </a>
        )}
      </div>
    </>
  );
}
