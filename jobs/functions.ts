import { getDb } from "@/db";
import { getDeps } from "@/lib/deps";
import { DRAFTS_AT_ONCE, draftLead } from "@/lib/services/drafts";
import { failRun, LEADS_AT_ONCE, MAX_WAVES, prepareRun, researchWave } from "@/lib/services/research";
import { inngest } from "./client";
import { advanceSequences, buildDigest, emailDigest, syncGmail, usersDueForDaily } from "@/lib/services/tracking";
import { requestDrafts } from "@/lib/services/drafts";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getPageReader } from "@/lib/links";
import { matchWaiting } from "@/lib/services/client-match";
import { claimCompanies, describeCompanies } from "@/lib/services/company-profile";
import { compareAndDraft, compareNew, handlers, MAX_BATCHES, newLeadsOf, startDailyResearch } from "./handlers";
import { reasonForLog } from "@/lib/log";

export const discoveryFn = inngest.createFunction(
  { id: "client-discovery", triggers: [{ event: "discovery/requested" }], retries: 1 },
  async ({ event, step }) => {
    const data = event.data as { userId: string };
    return step.run("discover", () => handlers["discovery/requested"](data));
  },
);

/**
 * One step per wave of leads researched side by side, so progress is saved between waves. A lead is described and
 * compared as soon as it is stored. Its drafts are written by another job while the next wave runs.
 */
export const researchRunFn = inngest.createFunction(
  {
    id: "research-run",
    triggers: [{ event: "research/run.requested" }],
    retries: 2,
    concurrency: { limit: 1, key: "event.data.userId" },
  },
  async ({ event, step }) => {
    const { userId, runId } = event.data as { userId: string; runId: string };
    await step.run("prepare", async () => {
      await prepareRun(await getDb(), runId, await getDeps());
    });
    for (let i = 0, done = false; i < MAX_WAVES && !done; i++) {
      let failed: string | null = null;
      try {
        ({ done } = await step.run(`wave-${i}`, async () => {
          const db = await getDb();
          return researchWave(db, runId, await getDeps(), LEADS_AT_ONCE, { onStored: compareNew(db, userId) });
        }));
      } catch (e) {
        // Out of retries. The leads stored so far are kept, and get their drafts.
        failed = (e as Error).message;
        done = true;
      }
      // Read first and marked in its own step, so a retry of either gives the same leads.
      const fresh = await step.run(`new-leads-${i}`, async () => newLeadsOf(await getDb(), userId, runId));
      if (fresh.length) {
        const leadIds = await step.run(`queue-${i}`, async () => requestDrafts(await getDb(), userId, fresh));
        await step.sendEvent(`follow-${i}`, [
          { name: "companies/requested", data: { userId } },
          { name: "drafts/requested", data: { userId, leadIds } },
        ]);
      }
      if (failed) {
        const why = failed;
        await step.run("failed", async () => failRun(await getDb(), runId, why));
      }
    }
    // Older leads that were never described, or were compared with an older client list.
    await step.sendEvent("companies", { name: "companies/requested", data: { userId } });
  },
);

/** One step per lead, so one failed draft does not redo the others. The limit counts steps: this many leads at once for a user. */
export const draftsFn = inngest.createFunction(
  {
    id: "drafts",
    triggers: [{ event: "drafts/requested" }],
    retries: 1,
    concurrency: { limit: DRAFTS_AT_ONCE, key: "event.data.userId" },
  },
  async ({ event, step }) => {
    const { userId, leadIds } = event.data as { userId: string; leadIds: string[] };
    await Promise.all(
      leadIds.map((id) =>
        step.run(`draft-${id}`, async () => {
          try {
            await compareAndDraft(await getDb(), userId, id, await getDeps());
          } catch (e) {
            // draftLead records the error on the lead for the user to see; do not retry the LLM calls.
            console.error(`Draft for lead ${id} failed`, reasonForLog(e));
          }
        }),
      ),
    );
  },
);

/** Says what each new lead's company does and which client it is like, 20 leads a step. Older leads without it are picked up in the same go. */
export const companiesFn = inngest.createFunction(
  {
    id: "companies",
    triggers: [{ event: "companies/requested" }],
    retries: 1,
    concurrency: { limit: 1, key: "event.data.userId" },
  },
  async ({ event, step }) => {
    const { userId } = event.data as { userId: string };
    for (let i = 0; i < MAX_BATCHES; i++) {
      const ids = await step.run(`claim-${i}`, async () => claimCompanies(await getDb(), userId));
      if (ids.length) await step.run(`describe-${i}`, async () => describeCompanies(await getDb(), userId, ids, { readPage: getPageReader() }));
      // After every batch, so the newest leads do not wait for older ones to be described.
      const matched = await step.run(`match-${i}`, async () => matchWaiting(await getDb(), userId));
      if (!ids.length && !matched) break;
    }
  },
);

/** Builds the client list and profile from what the user added in the quick setup. */
export const setupFn = inngest.createFunction(
  { id: "quick-setup", triggers: [{ event: "setup/requested" }], retries: 0, concurrency: { limit: 1, key: "event.data.userId" } },
  async ({ event, step }) => {
    const data = event.data as { userId: string };
    await step.run("build", () => handlers["setup/requested"](data));
  },
);

/** Reads a document while the user is still filling in the page. */
export const setupDocumentFn = inngest.createFunction(
  { id: "quick-setup-document", triggers: [{ event: "setup/document.added" }], retries: 0, concurrency: { limit: 5, key: "event.data.userId" } },
  async ({ event, step }) => {
    const data = event.data as { userId: string; documentId: string };
    await step.run("read", () => handlers["setup/document.added"](data));
  },
);

/** Every hour, starts the daily job for users whose local time is 9 AM (PRD: 9:00 AM in their time zone). */
export const dailySchedulerFn = inngest.createFunction(
  { id: "daily-scheduler", triggers: [{ cron: "0 * * * *" }] },
  async ({ step }) => {
    const ids = await step.run("find-users", async () => usersDueForDaily(await getDb()));
    if (ids.length) {
      await step.sendEvent(
        "start",
        ids.map((userId) => ({ name: "daily/user.requested", data: { userId } })),
      );
    }
    return { users: ids.length };
  },
);

/** The daily job for one user: Gmail sync, follow ups, digest, then the optional research run. */
export const dailyUserFn = inngest.createFunction(
  {
    id: "daily-user",
    triggers: [{ event: "daily/user.requested" }],
    retries: 2,
    concurrency: { limit: 1, key: "event.data.userId" },
  },
  async ({ event, step }) => {
    const { userId } = event.data as { userId: string };
    const sync = await step.run("gmail-sync", async () => syncGmail(await getDb(), userId, await getDeps()));
    const leadIds = await step.run("follow-ups", async () => {
      const db = await getDb();
      const { followUps } = await advanceSequences(db, userId);
      return requestDrafts(db, userId, followUps);
    });
    // Drafted before the user opens the home page, so its digest lists them.
    for (const id of leadIds) {
      await step.run(`follow-up-${id}`, async () => {
        try {
          await draftLead(await getDb(), userId, id, await getDeps());
        } catch (e) {
          console.error(`Follow up for lead ${id} failed`, reasonForLog(e));
        }
      });
    }
    // T5: the digest lives on the home page; it is also emailed to the user's own Gmail if they opted in.
    await step.run("digest", async () => {
      const db = await getDb();
      const res = await emailDigest(db, userId, (await getDeps()).google, await buildDigest(db, userId));
      await db.update(users).set({ lastDailyAt: new Date() }).where(eq(users.id, userId));
      return res;
    });
    const runId = await step.run("research", async () => startDailyResearch(await getDb(), userId));
    if (runId) await step.sendEvent("research", { name: "research/run.requested", data: { userId, runId } });
    return { sync, followUps: leadIds.length };
  },
);

export const functions = [discoveryFn, researchRunFn, draftsFn, companiesFn, setupFn, setupDocumentFn, dailySchedulerFn, dailyUserFn];
