import { getDb } from "@/db";
import { getDeps } from "@/lib/deps";
import { draftLead } from "@/lib/services/drafts";
import { prepareRun, researchNextLead } from "@/lib/services/research";
import { inngest } from "./client";
import { advanceSequences, buildDigest, emailDigest, syncGmail, usersDueForDaily } from "@/lib/services/tracking";
import { requestDrafts } from "@/lib/services/drafts";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { handlers, queueDraftsForRun, startDailyResearch } from "./handlers";

export const discoveryFn = inngest.createFunction(
  { id: "client-discovery", triggers: [{ event: "discovery/requested" }], retries: 1 },
  async ({ event, step }) => {
    const data = event.data as { userId: string };
    return step.run("discover", () => handlers["discovery/requested"](data));
  },
);

/** One step per lead, so a failure costs one lead and progress is saved between steps. */
export const researchRunFn = inngest.createFunction(
  {
    id: "research-run",
    triggers: [{ event: "research/run.requested" }],
    retries: 2,
    concurrency: { limit: 1, key: "event.data.userId" },
  },
  async ({ event, step }) => {
    const { runId } = event.data as { runId: string };
    await step.run("prepare", async () => {
      await prepareRun(await getDb(), runId, await getDeps());
    });
    for (let i = 0; i < 75; i++) {
      const { done } = await step.run(`lead-${i}`, async () => researchNextLead(await getDb(), runId, await getDeps()));
      if (done) break;
    }
    const queued = await step.run("queue-drafts", async () => queueDraftsForRun(await getDb(), runId));
    if (queued.leadIds.length) await step.sendEvent("drafts", { name: "drafts/requested", data: queued });
  },
);

/** One step per lead, so one failed draft does not redo the others. */
export const draftsFn = inngest.createFunction(
  {
    id: "drafts",
    triggers: [{ event: "drafts/requested" }],
    retries: 1,
    concurrency: { limit: 1, key: "event.data.userId" },
  },
  async ({ event, step }) => {
    const { userId, leadIds } = event.data as { userId: string; leadIds: string[] };
    for (const id of leadIds) {
      await step.run(`draft-${id}`, async () => {
        try {
          await draftLead(await getDb(), userId, id, await getDeps());
        } catch (e) {
          // draftLead records the error on the lead for the user to see; do not retry the LLM calls.
          console.error(`Draft for lead ${id} failed`, (e as Error).message);
        }
      });
    }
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
          console.error(`Follow up for lead ${id} failed`, (e as Error).message);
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

export const functions = [discoveryFn, researchRunFn, draftsFn, dailySchedulerFn, dailyUserFn];
