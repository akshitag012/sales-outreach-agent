import { requireUser } from "@/auth";
import { connectedEmail } from "@/lib/google/tokens";
import { OUTREACH_SIGN_IN } from "@/lib/roles";
import { setupRow, setupView } from "@/lib/services/quick-setup";
import { StartScreen } from "./start-screen";

export const metadata = { title: "Add what you know" };

/** Quick setup, screen 1: the company, and three ways to say what the user knows about its clients. */
export default async function StartPage(props: PageProps<"/outreach/start">) {
  const { db, user, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  const query = await props.searchParams;
  const [view, row, email] = await Promise.all([setupView(db, user.id), setupRow(db, user.id), connectedEmail(db, user.id)]);
  return (
    // The key keeps what was typed for one client from showing in the workspace of another.
    <StartScreen
      key={user.id}
      workspace={user.id}
      view={view}
      builtAt={row.builtAt?.toISOString() ?? null}
      email={email}
      actingAs={actingAs}
      connect={query.gmail === "connected" ? "done" : query.error ? "failed" : null}
    />
  );
}
