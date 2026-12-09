/**
 * Test only: lets the Playwright flow act as the lead and as the clock. Returns 404 unless the
 * test login and fixtures are both on and NODE_ENV is not production.
 */
import { NextResponse, type NextRequest } from "next/server";
import { auth, testLoginEnabled } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { getDeps } from "@/lib/deps";
import { fixtureMailer, fixtureOutbox } from "@/lib/email";
import { fixtureMailbox, simulateReply, simulateSend } from "@/lib/google/fixture";
import { runDaily } from "@/lib/services/tracking";

const enabled = () => testLoginEnabled && process.env.USE_FIXTURES === "1";

export async function POST(req: NextRequest) {
  if (!enabled()) return new NextResponse("Not found", { status: 404 });
  const session = await auth();
  const db = await getDb();
  const user = session?.user?.id ? await getUser(db, session.user.id) : null;
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const body = (await req.json()) as { action: string; days?: number; to?: string };
  const box = fixtureMailbox(user.email);

  if (body.action === "send-all-drafts") {
    const ids = [...box.drafts.keys()];
    for (const id of ids) simulateSend(user.email, id);
    return NextResponse.json({ sent: ids.length });
  }
  if (body.action === "reply") {
    const sent = box.messages.find((m) => m.labelIds.includes("SENT") && m.to.some((t) => t === body.to));
    if (!sent) return NextResponse.json({ error: "no sent message to that address" }, { status: 400 });
    simulateReply(user.email, sent.threadId);
    return NextResponse.json({ ok: true });
  }
  if (body.action === "daily") {
    const now = new Date(Date.now() + (body.days ?? 0) * 86_400_000);
    const res = await runDaily(db, user.id, { ...(await getDeps()), now: () => now, mailer: fixtureMailer });
    return NextResponse.json({ ...res, digest: res.digest?.digest, mail: fixtureOutbox().at(-1) ?? null });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
