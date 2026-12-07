import Link from "next/link";
import { requireUser } from "@/auth";
import { Badge, Card, PageHeader } from "@/components/ui";
import { isConnected } from "@/lib/google/tokens";
import { getVoiceProfile } from "@/lib/services/voice";
import { NotesEditor } from "./notes-editor";
import { VoiceSetup } from "./voice-setup";

export default async function VoicePage(props: PageProps<"/voice">) {
  const { db, user } = await requireUser();
  const params = await props.searchParams;
  const [connected, profile] = await Promise.all([isConnected(db, user.id), getVoiceProfile(db, user.id)]);
  const header = (
    <PageHeader title="Your voice" description="Drafts are written the way you write, or around a hook you choose." />
  );
  if (!connected) {
    return (
      <>
        {header}
        <Card title="Connect Gmail first">
          <Link href="/connect" className="text-sm underline">Go to the connect screen</Link>
        </Card>
      </>
    );
  }
  if (profile && params.redo !== "1") {
    return (
      <>
        {header}
        <div className="mb-4 flex items-center gap-3" data-testid="voice-saved">
          <Badge tone="green">Saved</Badge>
          <span className="text-sm text-zinc-600">
            {profile.mode === "learned"
              ? `Learned from ${profile.examples.length} example email${profile.examples.length === 1 ? "" : "s"}.`
              : "Using your hook idea."}
          </span>
          <Link href="/voice?redo=1" className="ml-auto text-sm underline">Start again</Link>
          <Link href="/strategy" className="text-sm underline">Next: follow up strategy</Link>
        </div>
        <div className="flex flex-col gap-6">
          {profile.mode === "hook" && (
            <Card title="Hook idea">
              <p className="whitespace-pre-line text-sm">{profile.hookText}</p>
            </Card>
          )}
          {profile.notes && <NotesEditor notes={profile.notes} />}
          {profile.examples.length > 0 && (
            <Card title="Kept examples">
              <ul className="flex flex-col gap-3 text-sm">
                {profile.examples.map((e, i) => (
                  <li key={i} className="rounded border border-zinc-100 p-3">
                    {e.subject && <p className="font-medium">{e.subject}</p>}
                    <p className="whitespace-pre-line text-zinc-700">{e.body}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </>
    );
  }
  return (
    <>
      {header}
      <VoiceSetup initialHook={profile?.mode === "hook" ? profile.hookText : null} />
    </>
  );
}
