import Link from "next/link";
import { OUTREACH_HOME, OUTREACH_PROFILE, OUTREACH_START } from "@/lib/roles";
import { Icon } from "./icons";

/** Where the user is on the way from what they know to the leads. Steps they can open are links. */
export function Steps({ at, hasList, hasLeads }: { at: 1 | 2; hasList: boolean; hasLeads: boolean }) {
  const steps = [
    { label: "Add what you know", href: OUTREACH_START, open: true },
    { label: "Check who we look for", href: OUTREACH_PROFILE, open: hasList },
    { label: "See the leads", href: OUTREACH_HOME, open: hasLeads },
  ];
  return (
    <ol className="qs-steps" aria-label="Setup steps">
      {steps.map((s, i) => {
        const now = i + 1 === at;
        return (
          <li key={s.href} data-now={now || undefined} data-done={i + 1 < at || undefined}>
            <span className="qs-step-n">{i + 1 < at ? <Icon name="yes" size={11} /> : i + 1}</span>
            {s.open && !now ? <Link href={s.href}>{s.label}</Link> : <span aria-current={now ? "step" : undefined}>{s.label}</span>}
          </li>
        );
      })}
    </ol>
  );
}
