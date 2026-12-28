import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOutreach } from "@/auth";
import { reasonOf } from "@/lib/claims";
import { shortNews } from "@/lib/headline";
import { isAway } from "@/lib/ooo";
import { OUTREACH_PROFILE, OUTREACH_START } from "@/lib/roles";
import { DAY_USED, noteVisit } from "@/lib/services/client-link";
import { needsSetup } from "@/lib/services/quick-setup";
import { LEADS_SHOWN, userView, type LeadRow } from "@/lib/services/user-view";
import { localParts } from "@/lib/today";
import type { ClientRelation } from "@/lib/types";
import { DescribeCompanies } from "./describe";
import { LeadList } from "./lead-list";
import type { CardMessage, LeadProps } from "./lead-parts";
import { RefreshWhile } from "./refresh";
import { SearchStrip, stripFor } from "./search-strip";

export const metadata = { title: "Leads" };

const dateOf = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const day = (iso: string) => dateOf(iso, { day: "numeric", month: "short" });
/** The year matters more than the day once it is not this one. */
const newsDay = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? day(iso) : dateOf(iso, { month: "short", year: "numeric" }));

/** The stored text is written for the logs. */
function draftProblem(error: string | null): string | null {
  if (!error) return null;
  if (/gmail draft was deleted/i.test(error)) return "The Gmail draft was deleted before it was sent. You can have a new one written.";
  if (/no email or linkedin/i.test(error)) return "There is no email address or LinkedIn profile for this person. Add an email under Contact details, then try again.";
  if (error === DAY_USED) return "Today's drafts are used up. Try again tomorrow.";
  if (/not connected/i.test(error)) return "Gmail is not connected, so the app could not check for earlier emails with them. Connect Gmail, then try again.";
  return "Something went wrong while it was being written. Nothing was sent.";
}

/** Only what the page shows goes to the browser. `visiting`: a client on their private link, who gets no address into a mailbox. */
function propsFor(r: LeadRow, today: string, tz: string, visiting: boolean): LeadProps {
  const l = r.lead;
  const { fact, guess } = reasonOf(l);
  const thread = !visiting && r.sent.findLast((m) => m.channel === "email" && m.gmailThreadId)?.gmailThreadId;
  return {
    isNew: r.isNew,
    added: day(r.added),
    state: r.state,
    drafting: r.drafting,
    status: r.status,
    act: r.act,
    fresh: r.fresh,
    lists: r.lists,
    skipped: r.skipped,
    askReply: r.askReply,
    reply: r.reply && { on: r.reply.on && day(r.reply.on), answered: r.reply.answered, url: thread ? `https://mail.google.com/mail/u/0/#all/${thread}` : null },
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
      fact,
      guess,
      headline: fact && (l.clientMatch?.headline ?? shortNews(fact, l.company, l.reasonDate)),
      reasonUrl: l.reasonUrl,
      reasonOn: l.reasonDate ? { short: newsDay(l.reasonDate, today), long: dateOf(l.reasonDate, { day: "numeric", month: "long", year: "numeric" }) } : null,
      // Turning down a lead on the setup pages is the same verdict.
      fitFeedback: l.outreachStatus === "rejected" ? "bad" : l.fitFeedback,
      fitNote: l.fitNote ?? l.rejectedReason,
      warmIntro: l.warmIntro,
      draftProblem: draftProblem(l.draftError),
      companyProfile: l.companyProfile,
      match: r.match && { why: r.match.why, client: r.match.client, relation: r.match.relation, strength: r.match.strength },
      kind: r.kind,
      looking: r.looking,
      awayUntil: isAway(l.oooUntil, today) ? day(l.oooUntil!) : null,
    },
    messages: r.messages.map(
      (m): CardMessage => ({
        id: m.id,
        channel: m.channel,
        stepNumber: m.stepNumber,
        subject: m.subject,
        body: m.approvedText ?? m.generatedText,
        to: m.toEmail ?? l.email,
        status: m.status as CardMessage["status"],
        inGmail: m.status === "approved" && !!m.gmailDraftId,
        flagged: m.status === "flagged" ? (m.quality?.reasons ?? []) : [],
      }),
    ),
    sent: r.sent.map((m) => ({
      id: m.id,
      channel: m.channel,
      stepNumber: m.stepNumber,
      subject: m.subject,
      body: m.approvedText ?? m.generatedText,
      on: m.sentAt ? day(localParts(m.sentAt, tz).date) : null,
    })),
    warm: r.warm.map((c) => ({ fullName: c.fullName, position: c.position, connectedOn: c.connectedOn })),
  };
}

const leads = (n: number, what = "") => `${n} ${what}${n === 1 ? "lead" : "leads"}`;

function headline({ newToday, counts }: { newToday: number; counts: { all: number; todo: number } }, searching: boolean, drafting: boolean) {
  if (!counts.all) return searching ? "Finding your first leads" : "No leads yet";
  if (newToday && counts.todo) return `${leads(newToday, "new ")} today, ${counts.todo} waiting for you`;
  if (counts.todo) return `${leads(counts.todo)} waiting for you`;
  if (newToday) return `${leads(newToday, "new ")} today${searching || drafting ? "" : ", none waiting for you"}`;
  return "Nothing is waiting for you";
}

/** The clients the leads are compared with, the ones the user knows best first. `fixed`: the reader cannot change them. */
function MatchedOn({ clients, fixed }: { clients: { company: string; relation: ClientRelation }[]; fixed: boolean }) {
  const of = (...r: ClientRelation[]) => clients.filter((c) => r.includes(c.relation));
  const worked = of("current", "past");
  const [lead, list] = worked.length
    ? ["Matched on your work with", [...worked, ...of("talking")]]
    : of("talking").length
      ? ["Matched on your talks with", of("talking")]
      : ["Matched on companies like", clients];
  if (!list.length) {
    if (fixed) return null;
    return (
      <p data-testid="matched-on">
        <Link href={OUTREACH_PROFILE}>Add the companies you work with</Link>, so each lead can say which one it is like.
      </p>
    );
  }
  const names = list.slice(0, 2).map((c) => c.company);
  const more = list.length - names.length;
  return (
    <p data-testid="matched-on">
      {lead} <b>{names[0]}</b>
      {names[1] && (
        <>
          {more ? ", " : " and "}
          <b>{names[1]}</b>
        </>
      )}
      {more > 0 && ` and ${more} more`}.{!fixed && <> <Link href={OUTREACH_PROFILE}>Edit</Link></>}
    </p>
  );
}

/** Outreach AI: every lead on one page, collapsed. Opening one shows why it was picked, its drafts and the verdict buttons. */
export default async function LeadsPage(props: PageProps<"/outreach">) {
  const { db, user, actingAs, visitor } = await requireOutreach();
  if (visitor) await noteVisit(db, user.id);
  const showAll = (await props.searchParams).all === "1";
  const v = await userView(db, user.id, { limit: showAll ? undefined : LEADS_SHOWN });
  const searching = !!v.search?.running;
  if (!visitor && !searching && !v.counts.all && (await needsSetup(db, user.id))) redirect(OUTREACH_START);

  const drafting = v.rows.filter((r) => r.drafting).length;
  const found = searching ? v.rows.filter((r) => r.fresh) : [];
  const latest = found.reduce<LeadRow | null>((a, r) => (!a || r.lead.createdAt > a.lead.createdAt ? r : a), null);
  const strip = stripFor(v.search, { latest: latest?.lead.company ?? null, drafting, visiting: !!visitor });
  return (
    <>
      <RefreshWhile on={searching || drafting > 0 || v.rows.some((r) => r.looking)} waiting={!!visitor && !v.counts.all} />
      <DescribeCompanies count={v.undescribed} searching={searching} />
      <section className="head pad">
        <div className="head-row">
          <h1>{headline(v, searching, drafting > 0)}</h1>
          <p className="muted">{dateOf(v.today, { weekday: "long", day: "numeric", month: "long" })}. Nothing is sent without you.</p>
        </div>
        <div className="head-row small">
          {(v.counts.all > 0 || searching) && <MatchedOn clients={v.clients} fixed={!!visitor} />}
          {!v.gmailConnected && !actingAs && !visitor && (
            <p data-testid="connect-gmail">
              <a href="/api/google/connect?for=outreach">Connect Gmail</a> to save approved emails as drafts and see replies here.
            </p>
          )}
        </div>
      </section>
      {strip && <SearchStrip strip={{ ...strip, fix: strip.fix && v.counts.all > 0 }} />}
      {v.counts.all > 0 || searching ? (
        <LeadList
          rows={v.rows.map((r) => propsFor(r, v.today, user.timeZone, !!visitor))}
          counts={v.counts}
          searching={searching}
          toFind={searching ? Math.max(0, v.search!.target - v.search!.found) : 0}
          hasConnections={v.connections > 0}
          hasClients={v.clients.length > 0}
          gmailConnected={v.gmailConnected && !visitor}
          actingAs={actingAs}
          visiting={!!visitor}
        />
      ) : visitor ? (
        <div className="empty" data-testid="leads-empty">
          <h2>Nothing to read yet</h2>
          <p>Your leads show up on this page once they are found. You can leave it open.</p>
        </div>
      ) : (
        <div className="empty" data-testid="leads-empty">
          <h2>{v.search?.broke ? "Start the search again" : v.search ? "Try a wider search" : "The search has not started yet"}</h2>
          <p>
            {v.search?.broke
              ? "The search stopped because of a fault on our side. What you set up is still there."
              : v.search
              ? "Add another kind of company, or a second job title to write to, then search again."
              : `${v.clients.length ? `The client list has ${v.clients.length} ${v.clients.length === 1 ? "company" : "companies"} on it. Check it` : "Check who to look for"}, then press Find leads. The first lead arrives in about a minute.`}
          </p>
          <Link className="btn btn-primary" href={OUTREACH_PROFILE}>
            {v.search && !v.search.broke ? "Change who to look for" : v.clients.length ? "Check the list" : "Check who to look for"}
          </Link>
        </div>
      )}
      {user.dailyRunEnabled && v.counts.all > 0 && (
        <footer className="foot pad">
          <span>New leads arrive at 9 every weekday morning in your time zone.</span>
        </footer>
      )}
    </>
  );
}
