/**
 * Workspaces an admin makes for their clients, so each client's documents, list and leads stay apart. A workspace is a
 * users row. Without the client's own email it gets an address nobody can sign in with; with it, the client lands in the
 * same workspace the first time they sign in.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { events, googleConnections, quickSetups, users } from "@/db/schema";
import { mayUseApp } from "@/lib/access";
import { track } from "@/lib/analytics";

const NOBODY = "@client.invalid";
export const hasNoSignIn = (email: string) => email.endsWith(NOBODY);

export type WorkspaceView = { id: string; name: string; email: string | null };

export const NewWorkspace = z.object({
  company: z.string().trim().min(1, "Write the client's name").max(120),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "That email address does not look right. Write it like name@company.com."),
});

export async function createWorkspace(db: Db, adminId: string, input: z.input<typeof NewWorkspace>): Promise<string> {
  const v = NewWorkspace.parse(input);
  if (v.email && (await db.query.users.findFirst({ where: eq(users.email, v.email) }))) throw new Error("Someone already uses the app with that email. Use another one, or leave it empty.");
  if (v.email && !mayUseApp(v.email)) throw new Error("This address may not sign in yet. Add it to ALLOWED_EMAILS in the app's settings, or leave the email empty.");
  const admin = await db.query.users.findFirst({ where: eq(users.id, adminId) });
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({ email: v.email ?? `${randomUUID()}${NOBODY}`, createdBy: adminId, timeZone: admin?.timeZone ?? "UTC" })
      .returning({ id: users.id });
    await tx.insert(quickSetups).values({ userId: row!.id, company: v.company });
    return row!.id;
  });
  await track(db, adminId, "client_workspace_created", { userId: id });
  return id;
}

/** Whether the workspace's own user has signed in to it. From then on it is theirs, whoever made it. */
export async function clientHasSignedIn(db: Db, userId: string): Promise<boolean> {
  const signedUp = await db.query.events.findFirst({ where: and(eq(events.userId, userId), eq(events.type, "signed_up")), columns: { id: true } });
  if (signedUp) return true;
  return !!(await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId), columns: { id: true } }));
}

export async function mayDeleteWorkspace(db: Db, adminId: string, workspace: { id: string; createdBy: string | null }): Promise<boolean> {
  return workspace.createdBy === adminId && !(await clientHasSignedIn(db, workspace.id));
}

/** The workspaces this admin made, newest first. */
export async function workspacesOf(db: Db, adminId: string): Promise<WorkspaceView[]> {
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name, company: quickSetups.company })
    .from(users)
    .leftJoin(quickSetups, eq(quickSetups.userId, users.id))
    .where(and(isNotNull(users.createdBy), eq(users.createdBy, adminId)))
    .orderBy(desc(users.createdAt));
  return rows.map((r) => ({ id: r.id, name: r.company ?? r.name ?? r.email, email: hasNoSignIn(r.email) ? null : r.email }));
}
