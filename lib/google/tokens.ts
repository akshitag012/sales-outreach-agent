import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { googleConnections } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { GoogleAccessEndedError, type GoogleApi, type TokenSet } from "./types";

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
  let fresh: TokenSet;
  try {
    fresh = await google.refreshAccessToken(decrypt(conn.refreshTokenEnc));
  } catch (e) {
    if (!(e instanceof GoogleAccessEndedError)) throw e;
    // Forget the dead token, unless the user reconnected in the meantime. The app then asks them to connect again.
    await db
      .update(googleConnections)
      .set({ refreshTokenEnc: null })
      .where(and(eq(googleConnections.userId, userId), eq(googleConnections.refreshTokenEnc, conn.refreshTokenEnc)));
    throw new GoogleNotConnectedError();
  }
  await db
    .update(googleConnections)
    .set({ accessTokenEnc: encrypt(fresh.accessToken), expiresAt: fresh.expiresAt })
    .where(eq(googleConnections.userId, userId));
  return fresh.accessToken;
}

/**
 * Runs a call with the user's token. After access is removed, the stored token looks valid for up to an hour while Google
 * answers 401. The token is then renewed once, which fails with GoogleNotConnectedError when access has really ended.
 */
export async function withAccessToken<T>(db: Db, userId: string, google: GoogleApi, call: (token: string) => Promise<T>): Promise<T> {
  try {
    return await call(await getAccessToken(db, userId, google));
  } catch (e) {
    if ((e as { status?: number }).status !== 401) throw e;
    await db.update(googleConnections).set({ expiresAt: null }).where(eq(googleConnections.userId, userId));
    return call(await getAccessToken(db, userId, google));
  }
}

/** The Gmail address the user connected, or null. */
export async function connectedEmail(db: Db, userId: string) {
  return (await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) }))?.googleEmail ?? null;
}

/** "ended" means the user connected before, but Google has since stopped accepting the stored access. */
export async function connectionState(db: Db, userId: string): Promise<"none" | "connected" | "ended"> {
  const conn = await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) });
  if (!conn) return "none";
  return conn.refreshTokenEnc || (conn.expiresAt && conn.expiresAt.getTime() > Date.now()) ? "connected" : "ended";
}

export async function isConnected(db: Db, userId: string) {
  return (await connectionState(db, userId)) === "connected";
}
