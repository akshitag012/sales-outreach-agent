import Link from "next/link";
import { requireUser } from "@/auth";
import { Badge, Card, PageHeader } from "@/components/ui";
import { isConnected } from "@/lib/google/tokens";
import { currentNotes, getVoiceProfile } from "@/lib/services/voice";
import { BASELINE_VOICE } from "@/prompts/baseline-voice";
import { NotesEditor } from "./notes-editor";
import { VoiceSetup } from "./voice-setup";

export default async function VoicePage(props: PageProps<"/voice">) {
  const { db, user } = await requireUser();
  const params = await props.searchParams;
  const [connected, profile] = await Promise.all([isConnected(db, user.id), getVoiceProfile(db, user.id)]);
  const header = (
    <PageHeader title="Your voice" description="Every draft starts from the baseline voice: plain, friendly and specific. Edit it here, teach it from your own emails, or build messages around a hook." />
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
              : profile.mode === "hook"
                ? "Using your hook idea."
                : "Using the baseline voice with your edits."}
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
          <NotesEditor notes={profile.notes ? currentNotes(profile.notes) : BASELINE_VOICE} />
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
      {!profile && (
        <div className="mb-6">
          <NotesEditor notes={BASELINE_VOICE} starter />
        </div>
      )}
      <VoiceSetup initialHook={profile?.mode === "hook" ? profile.hookText : null} />
    </>
  );
}
