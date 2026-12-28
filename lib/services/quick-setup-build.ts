/** Reads what the user added and builds the client list and profile. Runs as background jobs (jobs/handlers.ts). */
import type { Db } from "@/db";
import type { GoogleApi } from "@/lib/google";
import type { PageReader } from "@/lib/links";

export type BuildDeps = { google: GoogleApi; readPage: PageReader; now?: () => Date };

/** Reads one document as soon as it is added, so the build has less to do. */
export async function readDocument(_db: Db, _userId: string, _documentId: string): Promise<void> {
  throw new Error("Not built yet");
}

/** Turns every input into client rows and a draft profile, and records progress as it goes. */
export async function buildSetup(_db: Db, _userId: string, _deps: BuildDeps): Promise<void> {
  throw new Error("Not built yet");
}
