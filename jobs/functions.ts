import { getDb } from "@/db";
import { getDeps } from "@/lib/deps";
import { prepareRun, researchNextLead } from "@/lib/services/research";
import { inngest } from "./client";
import { handlers } from "./handlers";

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
  },
);

export const functions = [discoveryFn, researchRunFn];
