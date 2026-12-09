import { getDb } from "@/db";
import { getDeps } from "@/lib/deps";
import { draftLead } from "@/lib/services/drafts";
import { prepareRun, researchNextLead } from "@/lib/services/research";
import { inngest } from "./client";
import { handlers, queueDraftsForRun } from "./handlers";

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

export const functions = [discoveryFn, researchRunFn, draftsFn];
