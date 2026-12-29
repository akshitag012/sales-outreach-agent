import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { clientLinks, googleConnections, userOwnedTables, users } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import type { GoogleApi } from "@/lib/google";
import { track } from "@/lib/analytics";
import { clientHasSignedIn, hasNoSignIn } from "@/lib/services/workspaces";

/** A1: sign in creates one workspace (users row) per Google account. */
export async function upsertUserOnSignIn(
  db: Db,
  input: { email: string; name?: string | null },
): Promise<{ id: string; isNew: boolean }> {
  const email = input.email.trim().toLowerCase();
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) {
    // An admin made this workspace ahead of the first sign in. From now on it belongs to this person.
    if (existing.createdBy) {
      if (!(await clientHasSignedIn(db, existing.id))) await track(db, existing.id, "signed_up", {});
      // Whoever has the password of their private link would otherwise stay in an account that is now theirs, with their Gmail.
      await db.delete(clientLinks).where(eq(clientLinks.userId, existing.id));
    }
    if (!existing.name && input.name) await db.update(users).set({ name: input.name }).where(eq(users.id, existing.id));
    return { id: existing.id, isNew: false };
  }
  const [row] = await db
    .insert(users)
    .values({ email, name: input.name ?? null })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  if (!row) {
    const again = await db.query.users.findFirst({ where: eq(users.email, email) });
    return { id: again!.id, isNew: false };
  }
  await track(db, row.id, "signed_up", {});
  return { id: row.id, isNew: true };
}

export async function getUser(db: Db, userId: string) {
  return db.query.users.findFirst({ where: eq(users.id, userId) });
}

async function revokeConnection(db: Db, userId: string, google: GoogleApi) {
  const conn = await db.query.googleConnections.findFirst({
    where: eq(googleConnections.userId, userId),
  });
  if (!conn) return;
  const token = conn.refreshTokenEnc ?? conn.accessTokenEnc;
  try {
    await google.revokeToken(decrypt(token));
  } catch (e) {
    // Revocation failure must not keep the user's data around. Log without the token.
    console.error("Google revoke failed", { userId, error: (e as Error).message });
  }
}

/** A3: Disconnect Google revokes the token and removes the stored connection. */
export async function disconnectGoogle(db: Db, userId: string, google: GoogleApi) {
  await revokeConnection(db, userId, google);
  await db.delete(googleConnections).where(eq(googleConnections.userId, userId));
  await track(db, userId, "google_disconnected", {});
}

/**
 * A3: Delete all my data revokes the Google token and removes every row for the user. Workspaces they made for clients
 * without a sign in address go too: nobody else could ever open or delete those. The others stay, without their private link.
 */
export async function deleteAllUserData(db: Db, userId: string, google: GoogleApi) {
  await revokeConnection(db, userId, google);
  const made = await db.query.users.findMany({ where: eq(users.createdBy, userId), columns: { id: true, email: true } });
  const gone = [userId, ...made.filter((w) => hasNoSignIn(w.email)).map((w) => w.id)];
  await db.transaction(async (tx) => {
    if (made.length) await tx.delete(clientLinks).where(inArray(clientLinks.userId, made.map((w) => w.id)));
    for (const table of userOwnedTables) {
      await tx.delete(table).where(inArray(table.userId, gone));
    }
    await tx.delete(users).where(inArray(users.id, gone));
  });
}
