import { getGoogle } from "@/lib/google";
import { getUrlChecker } from "@/lib/links";
import type { ResearchDeps } from "@/lib/services/research";

/** External clients for jobs. Each module picks live or fixture by USE_FIXTURES. */
export async function getDeps(): Promise<ResearchDeps> {
  return { google: await getGoogle(), checkUrl: getUrlChecker() };
}
