import Link from "next/link";
import { requireUser } from "@/auth";
import { canSetUp, OUTREACH_SIGN_IN } from "@/lib/roles";
import { LEADS_SHOWN, userView, type LeadRow } from "@/lib/services/user-view";
import { localParts } from "@/lib/today";
import type { CardMessage, LeadProps } from "./lead-detail";
import { LeadList } from "./lead-list";
import { RefreshWhile } from "./refresh";

export const metadata = { title: "Leads" };

const dateOf = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });

/** Only what the page shows goes to the browser. */
function propsFor(r: LeadRow, tz: string): LeadProps {
  const l = r.lead;
  return {
    isNew: r.isNew,
    added: dateOf(r.added, { day: "numeric", month: "short" }),
    state: r.state,
    drafting: r.drafting,
    status: r.status,
    lists: r.lists,
    skipped: r.skipped,
    lead: {
      id: l.id,
      company: l.company,
      website: l.website,
      stakeholderName: l.stakeholderName,
      title: l.title,
      email: l.email,
      emailSource: l.emailSource,
      linkedinUrl: l.linkedinUrl,
      about: l.about,
      reason: l.reason,
      reasonGuess: l.reasonGuess,
      reasonUrl: l.reasonUrl,
      reasonDate: l.reasonDate,
      // Turning down a lead on the setup pages is the same verdict.
      fitFeedback: l.outreachStatus === "rejected" ? "bad" : l.fitFeedback,
      fitNote: l.fitNote ?? l.rejectedReason,
      warmIntro: l.warmIntro,
      draftError: l.draftError,
      companyProfile: l.companyProfile,
      match: l.clientMatch && { why: l.clientMatch.why, client: l.clientMatch.client, relation: l.clientMatch.relation, strength: l.clientMatch.strength },
      kind: r.kind,
      looking: r.looking,
    },
    messages: r.messages.map(
      (m): CardMessage => ({
        id: m.id,
        channel: m.channel,
        stepNumber: m.stepNumber,
        subject: m.subject,
        body: m.approvedText ?? m.generatedText,
        status: m.status as CardMessage["status"],
        flagged: m.status === "flagged" ? (m.quality?.reasons ?? []) : [],
      }),
    ),
    sent: r.sent.map((m) => ({
      id: m.id,
      channel: m.channel,
      stepNumber: m.stepNumber,
      subject: m.subject,
      body: m.approvedText ?? m.generatedText,
      on: m.sentAt ? dateOf(localParts(m.sentAt, tz).date, { day: "numeric", month: "short" }) : null,
    })),
    warm: r.warm,
  };
}

/** Outreach AI: every lead on one page, collapsed. Opening one shows its details, drafts and the verdict buttons. */
export default async function LeadsPage(props: PageProps<"/outreach">) {
  const { db, user, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  const showAll = (await props.searchParams).all === "1";
  const v = await userView(db, user.id, { limit: showAll ? undefined : LEADS_SHOWN });
  const first = (user.name ?? "").split(" ")[0];
  const n = v.newToday || v.counts.todo;
  return (
    <>
      <RefreshWhile on={v.rows.some((r) => r.drafting)} />
      <section className="head pad">
        <p className="mono muted">{dateOf(v.today, { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1>
          {first ? `${first}, ` : ""}
          {n > 0 ? (
            <>
              <span className="blue">
                {n} {v.newToday ? "new " : ""}
                {n === 1 ? "lead" : "leads"}
              </span>{" "}
              {v.newToday ? "today" : "waiting for you"}
            </>
          ) : (
            "you're all caught up"
          )}
        </h1>
        <p className="body lede">Open a lead to see why to write now, say if it is a good fit, and approve the draft. Nothing is sent without you.</p>
      </section>

      {!v.gmailConnected && !actingAs && (
        <div className="pad" style={{ paddingBottom: 32 }}>
          <div className="notice" data-testid="connect-gmail">
            <p className="body">Connect Gmail so approved emails land in your drafts and the app can see replies. It never sends email for you.</p>
            <a className="btn btn-primary" href="/api/google/connect?for=outreach">
              Connect Gmail
            </a>
          </div>
        </div>
      )}

      {v.counts.all === 0 ? (
        <div className="empty" data-testid="leads-empty">
          <h2>No leads yet</h2>
          <p className="body">
            {user.dailyRunEnabled ? (
              "New leads arrive at 9 every weekday morning."
            ) : canSetUp(role) ? (
              <>
                The daily search is off. <Link href="/setup">Finish setting up</Link> to get leads.
              </>
            ) : (
              "Your daily search has not started yet. The person who set up your account can switch it on."
            )}{" "}
            You can add your LinkedIn connections in the meantime, so each lead shows who you know there.
          </p>
          <Link className="btn btn-soft" style={{ marginTop: 24 }} href="/outreach/warm">
            Add LinkedIn connections
          </Link>
        </div>
      ) : (
        <LeadList
          rows={v.rows.map((r) => propsFor(r, user.timeZone))}
          counts={v.counts}
          hasConnections={v.connections > 0}
          gmailConnected={v.gmailConnected}
          actingAs={actingAs}
        />
      )}
      {user.dailyRunEnabled && (
        <footer className="foot pad mono-sm">
          <span>New leads arrive at 9 every weekday morning in your time zone</span>
        </footer>
      )}
    </>
  );
}
