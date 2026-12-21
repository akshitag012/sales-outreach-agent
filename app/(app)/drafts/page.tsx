import Link from "next/link";
import { requireUser } from "@/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Button, Card, PageHeader } from "@/components/ui";
import { isAway } from "@/lib/ooo";
import { gmailSimulated } from "@/lib/google/mode";
import { listQueue } from "@/lib/services/drafts";
import { getVoiceProfile } from "@/lib/services/voice";
import { timingProblems } from "@/lib/timing";
import { draftLeadsAction, markSentAction } from "./actions";
import { CopyAndOpen } from "./copy-and-open";
import { LeadDrafts } from "./draft-card";

const gmailDraftLink = (messageId: string) => `https://mail.google.com/mail/u/0/#drafts?compose=${messageId}`;

export default async function DraftsPage() {
  const { db, user } = await requireUser();
  const [q, voice] = await Promise.all([listQueue(db, user.id), getVoiceProfile(db, user.id)]);
  const today = q.today;
  const pausedLeads = [...new Map(q.paused.map((r) => [r.lead.id, r.lead])).values()];
  const linkedinToSend = q.approved.filter((r) => r.message.channel === "linkedin");
  // One card per lead and step, holding its email and LinkedIn drafts.
  const byKey = new Map<string, { lead: (typeof q.toReview)[number]["lead"]; drafts: (typeof q.toReview)[number]["message"][] }>();
  const redrafting = new Set(q.redrafting.map((r) => r.message.id));
  for (const { message, lead } of [...q.toReview, ...q.redrafting.filter((r) => !isAway(r.lead.oooUntil, today))]) {
    const key = `${lead.id}:${message.stepNumber}`;
    const g = byKey.get(key) ?? { lead, drafts: [] };
    g.drafts.push(message);
    byKey.set(key, g);
  }
  const groups = [...byKey.values()];
  // A failed redraft is shown on the lead's own card.
  const failed = q.failed.filter((l) => !q.redrafting.some((r) => r.lead.id === l.id));
  const simulated = gmailSimulated();
  const emailsApproved = q.approved.filter((r) => r.message.channel === "email").slice(0, 20);

  return (
    <>
      <PageHeader
        title="Drafts"
        description="Every draft waits for you. Approving an email creates a draft in your Gmail, addressed to the lead; you send it from Gmail. Nothing is sent from this app."
        actions={
          q.undrafted.length > 0 ? (
            <form action={draftLeadsAction}>
              <Button type="submit">Draft {q.undrafted.length} new lead{q.undrafted.length === 1 ? "" : "s"}</Button>
            </form>
          ) : undefined
        }
      />

      {!!voice?.notes?.unconfirmed?.length && (
        <p className="mb-6 rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="offer-unconfirmed">
          Your {voice.notes.unconfirmed.join(" and ")} on the Voice page {voice.notes.unconfirmed.length > 1 ? "are guesses" : "is a guess"}, so new drafts leave the details out.{" "}
          <Link href="/voice" className="underline">Confirm or correct it</Link>
        </p>
      )}

      {q.drafting.length > 0 && (
        <Card className="mb-6" title={`Writing ${q.drafting.length} draft${q.drafting.length === 1 ? "" : "s"}...`} description={q.drafting.map((l) => l.company).join(", ")}>
          <AutoRefresh />
        </Card>
      )}

      {failed.length > 0 && (
        <Card className="mb-6" title="Could not draft">
          <ul className="flex flex-col gap-2 text-sm">
            {failed.map((l) => (
              <li key={l.id} className="flex items-center gap-3">
                <span className="font-medium">{l.company}</span>
                <span className="text-zinc-600">{l.draftError}</span>
                {(l.email || l.linkedinUrl) && (
                  <form action={draftLeadsAction} className="ml-auto">
                    <input type="hidden" name="leadId" value={l.id} />
                    <button className="text-xs underline">Try again</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <section className="mb-8 flex flex-col gap-4" data-testid="queue">
        <h2 className="text-lg font-semibold">Waiting for approval ({groups.length})</h2>
        {groups.length === 0 && (
          <p className="text-sm text-zinc-500">
            Nothing to review. New leads from <Link href="/leads" className="underline">a research run</Link> are drafted automatically.
          </p>
        )}
        {groups.map((g) => (
          <LeadDrafts
            key={`${g.lead.id}-${g.drafts[0]!.stepNumber}`}
            lead={{
              id: g.lead.id,
              company: g.lead.company,
              stakeholderName: g.lead.stakeholderName,
              title: g.lead.title,
              email: g.lead.email,
              linkedinUrl: g.lead.linkedinUrl,
              about: g.lead.about,
              reason: g.lead.reason,
              reasonGuess: g.lead.reasonGuess,
              reasonUrl: g.lead.reasonUrl,
              reasonDate: g.lead.reasonDate,
            }}
            drafts={g.drafts
              .sort((a, b) => (a.channel === "email" ? -1 : 1) - (b.channel === "email" ? -1 : 1))
              .map((m) => ({
                messageId: m.id,
                redraft: redrafting.has(m.id) ? { error: g.lead.draftRequestedAt ? null : g.lead.draftError } : null,
                channel: m.channel,
                stepNumber: m.stepNumber,
                subject: m.subject,
                body: m.generatedText,
                flaggedReasons: m.status === "flagged" ? (m.quality?.reasons ?? []) : null,
                // Checked again on every view: a date can pass while the draft waits.
                timing: timingProblems(`${m.subject ?? ""}\n${m.generatedText}`, today, [g.lead.reason ?? ""]).filter((p) => !m.quality?.reasons.includes(p)),
              }))}
            done={q.approved
              .filter((r) => r.lead.id === g.lead.id)
              .map((r) => ({ channel: r.message.channel, status: r.message.channel === "email" ? (simulated ? "in simulated Gmail drafts" : "in Gmail drafts") : "approved" }))}
          />
        ))}
      </section>

      {pausedLeads.length > 0 && (
        <Card className="mb-6" title="Paused: out of office" description="These drafts come back to the queue on the day the lead returns. Change the date, or end the pause, on the Leads page.">
          <ul className="flex flex-col gap-1 text-sm" data-testid="paused-drafts">
            {pausedLeads.map((l) => (
              <li key={l.id}>
                <span className="font-medium">{l.company}</span>, {l.stakeholderName}: {l.oooStated ? "back" : "no return date given, waiting until"} {l.oooUntil}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {linkedinToSend.length > 0 && (
        <Card className="mb-6" title="LinkedIn messages to send" description="Copy and open puts the message on your clipboard and opens the profile. Paste it, send it yourself, then mark it as sent.">
          <ul className="flex flex-col gap-4">
            {linkedinToSend.map(({ message: m, lead: l }) => (
              <li key={m.id} className="flex flex-col gap-2 border-t border-zinc-100 pt-3" data-testid="linkedin-to-send">
                <div className="flex items-center gap-3">
                  <span className="font-medium">{l.company}</span>
                  <span className="text-sm text-zinc-600">{l.stakeholderName}</span>
                  {isAway(l.oooUntil, today) && <Badge tone="amber">Out of office until {l.oooUntil}: do not send yet</Badge>}
                </div>
                <p className="whitespace-pre-wrap rounded bg-zinc-50 p-2 text-sm">{m.approvedText}</p>
                <div className="flex items-center gap-3">
                  {l.linkedinUrl && <CopyAndOpen text={m.approvedText ?? ""} url={l.linkedinUrl} company={l.company} />}
                  <form action={markSentAction}>
                    <input type="hidden" name="messageId" value={m.id} />
                    <Button type="submit" variant="secondary" aria-label={`Mark ${l.company} as sent`}>
                      Mark as sent
                    </Button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {emailsApproved.length > 0 && (
        <Card
          title={simulated ? "In your simulated Gmail drafts" : "In your Gmail drafts"}
          description={simulated ? "Sample data: nothing was created in a real Gmail account." : "Send these from Gmail. The daily check notices when they are sent."}
        >
          <ul className="flex flex-col gap-2 text-sm">
            {emailsApproved.map(({ message: m, lead: l }) => (
              <li key={m.id} className="flex items-center gap-3" data-testid="gmail-draft">
                <span className="font-medium">{l.company}</span>
                <span className="text-zinc-600">{m.subject}</span>
                <Badge tone={simulated ? "amber" : "green"}>{simulated ? "Simulated Gmail draft" : "Gmail draft"}</Badge>
                {isAway(l.oooUntil, today) && <Badge tone="amber">Out of office until {l.oooUntil}: do not send yet</Badge>}
                {m.gmailMessageId && !simulated && (
                  <a href={gmailDraftLink(m.gmailMessageId)} target="_blank" rel="noreferrer" className="ml-auto underline">
                    Open in Gmail
                  </a>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
