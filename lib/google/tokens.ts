import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { googleConnections } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import type { GoogleApi, TokenSet } from "./types";

export class GoogleNotConnectedError extends Error {
  constructor() {
    super("Gmail and Calendar are not connected");
  }
}

/** Stores the connection with tokens encrypted at rest (A2, A3). */
export async function saveConnection(db: Db, userId: string, tokens: TokenSet, googleEmail: string) {
  const existing = await db.query.googleConnections.findFirst({
    where: eq(googleConnections.userId, userId),
  });
  const values = {
    userId,
    googleEmail,
    scopes: tokens.scope,
    accessTokenEnc: encrypt(tokens.accessToken),
    // Google returns a refresh token only on first consent; keep the old one otherwise.
    refreshTokenEnc: tokens.refreshToken ? encrypt(tokens.refreshToken) : (existing?.refreshTokenEnc ?? null),
    expiresAt: tokens.expiresAt,
  };
  if (existing) {
    await db.update(googleConnections).set(values).where(eq(googleConnections.userId, userId));
  } else {
    await db.insert(googleConnections).values(values);
  }
}

/** Returns a valid access token, refreshing it when it expires within a minute. */
export async function getAccessToken(db: Db, userId: string, google: GoogleApi): Promise<string> {
  const conn = await db.query.googleConnections.findFirst({
    where: eq(googleConnections.userId, userId),
  });
  if (!conn) throw new GoogleNotConnectedError();
  if (conn.expiresAt && conn.expiresAt.getTime() > Date.now() + 60_000) {
    return decrypt(conn.accessTokenEnc);
  }
  if (!conn.refreshTokenEnc) throw new GoogleNotConnectedError();
  const fresh = await google.refreshAccessToken(decrypt(conn.refreshTokenEnc));
  await db
    .update(googleConnections)
    .set({ accessTokenEnc: encrypt(fresh.accessToken), expiresAt: fresh.expiresAt })
    .where(eq(googleConnections.userId, userId));
  return fresh.accessToken;
}

/** The Gmail address the user connected, or null. */
export async function connectedEmail(db: Db, userId: string) {
  return (await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) }))?.googleEmail ?? null;
}

export async function isConnected(db: Db, userId: string) {
  return !!(await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) }));
}
