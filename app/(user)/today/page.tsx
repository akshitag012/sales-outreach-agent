import Link from "next/link";
import { requireUser } from "@/auth";
import { userView } from "@/lib/services/user-view";
import { LeadCard, type CardMessage } from "./lead-card";
import { RefreshWhile } from "./refresh";

export const metadata = { title: "Today" };

function longDate(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

/** The user view: today's leads, each with its drafts, lead feedback and warm paths. */
export default async function TodayPage() {
  const { db, user, actingAs } = await requireUser();
  const v = await userView(db, user.id);
  const first = (user.name ?? "").split(" ")[0];
  const ready = v.cards.filter((c) => c.state !== "approved");
  const approved = v.cards.filter((c) => c.state === "approved");
  return (
    <>
      <RefreshWhile on={v.cards.some((c) => c.state === "writing")} />
      <section className="head pad">
        <p className="mono muted">{longDate(v.today)}</p>
        <h1>
          {first ? `${first}, ` : ""}
          {v.counts.newToday > 0 ? (
            <>
              <span className="blue">{v.counts.newToday} new {v.counts.newToday === 1 ? "lead" : "leads"}</span> today
            </>
          ) : ready.length > 0 ? (
            <>
              <span className="blue">{ready.length} {ready.length === 1 ? "lead" : "leads"}</span> waiting for you
            </>
          ) : (
            "you're all caught up"
          )}
        </h1>
        <p className="body lede">
          Each lead has a reason to reach out now and drafts in your voice. Edit, approve, or tell it what to change. Nothing is sent without
          you: emails go to your Gmail drafts, and you send LinkedIn messages yourself.
        </p>
      </section>

      <section className="stats" aria-label="Summary">
        <div className="stat">
          <div className="stat-num hot" data-testid="count-new">{v.counts.newToday}</div>
          <p className="body">new today</p>
        </div>
        <div className="stat">
          <div className="stat-num" data-testid="count-review">{v.counts.toReview}</div>
          <p className="body">leads with drafts to review</p>
        </div>
        <div className="stat">
          <div className="stat-num" data-testid="count-send">{v.counts.toSend}</div>
          <p className="body">approved LinkedIn messages to send</p>
        </div>
        <div className="stat">
          <div className="stat-num">{v.counts.sentThisWeek}</div>
          <p className="body">sent in the last 7 days</p>
        </div>
      </section>

      {!v.gmailConnected && !actingAs && (
        <div className="pad rule" style={{ paddingTop: 24, paddingBottom: 24 }}>
          <div className="notice" data-testid="connect-gmail">
            <p className="body">
              Connect Gmail so approved emails land in your drafts and the app can see replies. It never sends email for you.
            </p>
            <a className="btn btn-primary" href="/api/google/connect">
              Connect Gmail
            </a>
          </div>
        </div>
      )}

      {v.cards.length === 0 ? (
        <div className="empty" data-testid="today-empty">
          <h2>No leads waiting</h2>
          <p className="body">New leads arrive at 9 every weekday morning. You can add your LinkedIn connections in the meantime, so each lead shows who you know there.</p>
          <Link className="btn btn-soft" style={{ marginTop: 24 }} href="/warm">
            Add LinkedIn connections
          </Link>
        </div>
      ) : (
        <>
          {[...ready, ...approved].map((c, i) => (
            <LeadCard
              key={c.lead.id}
              index={i}
              isNew={c.isNew}
              state={c.state}
              lead={{
                id: c.lead.id,
                company: c.lead.company,
                website: c.lead.website,
                stakeholderName: c.lead.stakeholderName,
                title: c.lead.title,
                email: c.lead.email,
                linkedinUrl: c.lead.linkedinUrl,
                about: c.lead.about,
                reason: c.lead.reason,
                reasonGuess: c.lead.reasonGuess,
                reasonUrl: c.lead.reasonUrl,
                reasonDate: c.lead.reasonDate,
                fitFeedback: c.lead.fitFeedback,
                fitNote: c.lead.fitNote,
                warmIntro: c.lead.warmIntro,
                draftError: c.lead.draftError,
              }}
              messages={c.messages.map(
                (m): CardMessage => ({
                  id: m.id,
                  channel: m.channel,
                  stepNumber: m.stepNumber,
                  subject: m.subject,
                  body: m.approvedText ?? m.generatedText,
                  status: m.status as CardMessage["status"],
                  flagged: m.status === "flagged" ? (m.quality?.reasons ?? []) : [],
                }),
              )}
              warm={c.warm}
              hasConnections={v.connections > 0}
              gmailConnected={v.gmailConnected}
              actingAs={actingAs}
            />
          ))}
        </>
      )}
      <footer className="foot pad mono-sm">
        <span>Leads arrive at 9 every weekday morning in your time zone</span>
        <Link href="/help/linkedin">How LinkedIn sending works</Link>
      </footer>
    </>
  );
}
