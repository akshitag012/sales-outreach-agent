import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { OUTREACH_SIGN_IN, OUTREACH_START } from "@/lib/roles";
import { setupView } from "@/lib/services/quick-setup";
import { MAX_LEADS, MIN_LEADS, RUNS_PER_DAY } from "@/lib/services/research";
import { searchesLeft } from "@/lib/services/search-limit";
import { searchView } from "@/lib/services/user-view";
import { localParts } from "@/lib/today";
import { ProfileScreen } from "./profile-screen";

export const metadata = { title: "Who we look for" };

/** "4:10 pm today", where the user is. */
function when(at: Date, now: Date, timeZone: string) {
  const time = at.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
  return `${time} ${localParts(at, timeZone).date === localParts(now, timeZone).date ? "today" : "tomorrow"}`;
}

/** Quick setup, screen 2: the client list and who to look for. Both can be changed before a search starts. */
export default async function ProfilePage() {
  const { db, user } = await requireUser(OUTREACH_SIGN_IN);
  const now = new Date();
  const view = await setupView(db, user.id, now);
  if (view.status === "building" || (!view.profile && !view.clients.length)) redirect(OUTREACH_START);
  const [search, limit] = await Promise.all([searchView(db, user.id, now), searchesLeft(db, user.id, now)]);
  return (
    <ProfileScreen
      key={user.id}
      workspace={user.id}
      view={view}
      search={search?.running ? { found: search.found, target: search.target } : null}
      target={Math.min(MAX_LEADS, Math.max(MIN_LEADS, user.leadTarget))}
      limit={limit.at ? `All ${RUNS_PER_DAY} searches for today are used. The next one can start at ${when(limit.at, now, user.timeZone)}.` : null}
    />
  );
}
