import { Dictate } from "@/components/dictate";
import type { leads } from "@/db/schema";
import { Badge } from "@/components/ui";
import { AboutPerson, LinkedInLink } from "@/components/person-about";
import { isAway } from "@/lib/ooo";
import { awayAction, markRepliedAction, rejectLeadAction } from "@/app/(app)/leads/actions";

type Lead = typeof leads.$inferSelect;

const STATUS_TONE: Record<Lead["outreachStatus"], "zinc" | "green" | "amber" | "red" | "blue"> = {
  not_contacted: "zinc",
  drafted: "blue",
  approved: "blue",
  sent: "green",
  follow_up_needed: "amber",
  replied: "green",
  closed: "zinc",
  rejected: "red",
};

export const STATUS_LABEL: Record<Lead["outreachStatus"], string> = {
  not_contacted: "Not contacted",
  drafted: "Drafted",
  approved: "Approved",
  sent: "Sent",
  follow_up_needed: "Follow up needed",
  replied: "Replied",
  closed: "Closed",
  rejected: "Rejected",
};

function emailSourceLabel(src: string | null) {
  if (!src) return "";
  if (src === "apollo") return "Apollo";
  if (src === "hunter") return "Hunter";
  try {
    return new URL(src).hostname.replace(/^www\./, "");
  } catch {
    return src;
  }
}

/** Statuses where a follow up can still go out, so an out of office pause matters. */
const OPEN: Lead["outreachStatus"][] = ["drafted", "approved", "sent", "follow_up_needed"];

export function LeadsTable({ rows, today, allowReject = true }: { rows: Lead[]; /** The date where the user is. */ today: string; allowReject?: boolean }) {
  if (rows.length === 0) return <p className="text-sm text-zinc-500">No leads yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-sm" data-testid="leads-table">
        <thead>
          <tr className="border-b border-zinc-200 text-left text-xs uppercase text-zinc-500">
            <th className="py-2 pr-3">Company</th>
            <th className="pr-3">Contact</th>
            <th className="pr-3">Reason for choosing</th>
            <th className="pr-3">Sub persona</th>
            <th className="pr-3">Fit</th>
            <th className="pr-3">Status</th>
            {allowReject && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id} className="border-b border-zinc-100 align-top" data-testid="lead-row">
              <td className="py-3 pr-3">
                <a href={l.website ?? "#"} target="_blank" rel="noreferrer" className="font-medium underline">
                  {l.company}
                </a>
              </td>
              <td className="py-3 pr-3">
                <div>{l.stakeholderName}</div>
                <div className="text-xs text-zinc-500">{l.title}</div>
                {l.email ? (
                  <div className="text-xs">
                    {l.email} <span className="text-zinc-400">via {emailSourceLabel(l.emailSource)}</span>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-400">No email found</div>
                )}
                <LinkedInLink url={l.linkedinUrl} about={l.about} />
                {l.about && l.about.length > 0 && (
                  <details className="mt-1 max-w-xs" data-testid="lead-detail">
                    <summary className="cursor-pointer text-xs underline">About {l.stakeholderName?.split(" ")[0]}</summary>
                    <div className="mt-1">
                      <AboutPerson name={l.stakeholderName} about={l.about} heading={false} />
                    </div>
                  </details>
                )}
              </td>
              <td className="max-w-md py-3 pr-3">
                <p>{l.reason}</p>
                {l.reasonUrl && (
                  <a href={l.reasonUrl} target="_blank" rel="noreferrer" className="text-xs underline">
                    Source{l.reasonDate ? `, ${l.reasonDate}` : ""}
                  </a>
                )}
                {l.noRecentSignal && (
                  <div className="mt-1">
                    <Badge tone="amber">No recent signal</Badge>
                  </div>
                )}
              </td>
              <td className="py-3 pr-3">{l.subPersona}</td>
              <td className="py-3 pr-3">{l.fitScore}/5</td>
              <td className="py-3 pr-3">
                <Badge tone={STATUS_TONE[l.outreachStatus]}>{STATUS_LABEL[l.outreachStatus]}</Badge>
                {l.rejectedReason && <div className="mt-1 text-xs text-zinc-500">{l.rejectedReason}</div>}
                {OPEN.includes(l.outreachStatus) && isAway(l.oooUntil, today) && (
                  <div className="mt-1 text-xs" data-testid="out-of-office">
                    <Badge tone="amber">Out of office</Badge>
                    <p className="mt-1 text-zinc-600">
                      {l.oooStated ? `Back ${l.oooUntil}.` : `No return date given, waiting until ${l.oooUntil}.`} No messages before then.
                    </p>
                    <form action={awayAction} className="mt-1 flex flex-wrap items-center gap-2">
                      <input type="hidden" name="leadId" value={l.id} />
                      <input
                        type="date"
                        name="until"
                        defaultValue={l.oooUntil!}
                        aria-label={`Return date for ${l.company}`}
                        className="rounded border border-zinc-300 px-1 py-0.5 text-xs"
                      />
                      <button className="underline" name="do" value="save" aria-label={`Save return date for ${l.company}`}>Save date</button>
                      <button className="underline" name="do" value="end" aria-label={`End the pause for ${l.company}`}>End pause</button>
                    </form>
                  </div>
                )}
                {l.nextTouchAt && !isAway(l.oooUntil, today) && (l.outreachStatus === "sent" || l.outreachStatus === "follow_up_needed") && (
                  <div className="mt-1 text-xs text-zinc-500">
                    {l.currentStep >= 3 ? "Closes" : `Follow up ${l.currentStep + 1}`} {l.nextTouchAt.toISOString().slice(0, 10)}
                  </div>
                )}
                {(l.outreachStatus === "sent" || l.outreachStatus === "follow_up_needed") && (
                  <form action={markRepliedAction} className="mt-1">
                    <input type="hidden" name="leadId" value={l.id} />
                    <button className="text-xs underline" aria-label={`Mark ${l.company} as replied`}>
                      Mark as replied
                    </button>
                  </form>
                )}
              </td>
              {allowReject && (
                <td className="py-3">
                  {l.outreachStatus !== "rejected" && (
                    <details>
                      <summary className="cursor-pointer text-xs text-zinc-600 underline">Reject</summary>
                      <form action={rejectLeadAction} className="mt-2 flex flex-col gap-2">
                        <input type="hidden" name="leadId" value={l.id} />
                        <Dictate className="w-56">
                          <input
                            name="reason"
                            required
                            placeholder="Why is this a bad fit?"
                            aria-label={`Reason for rejecting ${l.company}`}
                            className="w-full rounded border border-zinc-300 px-2 py-1 text-xs"
                          />
                        </Dictate>
                        <button className="self-start rounded bg-zinc-900 px-2 py-1 text-xs text-white">Reject lead</button>
                      </form>
                    </details>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
