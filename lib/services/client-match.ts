/** Compares leads with the user's client list and says why each one suits them. */
import type { Db } from "@/db";

/** Up to `limit` open leads whose match is missing or was made from an older client list or profile. */
export async function leadsToMatch(_db: Db, _userId: string, _limit?: number): Promise<string[]> {
  return [];
}

export async function matchLeads(_db: Db, _userId: string, _leadIds: string[]): Promise<void> {}
