import { unstable_rethrow } from "next/navigation";

type Reply = { error?: string };

/**
 * An action's answer, or a message when the app could not be reached. When the action sent the user to another page, that
 * is thrown on, so call this inside a transition.
 */
export async function settle<T extends Reply>(reply: Promise<T>, unreached: string): Promise<T | { error: string }> {
  try {
    return await reply;
  } catch (e) {
    unstable_rethrow(e);
    return { error: unreached };
  }
}

/** The same outside a transition. Null: the user is on the way to another page and there is nothing to say. */
export async function settleOrLeave<T extends Reply>(reply: Promise<T>, unreached: string): Promise<T | { error: string } | null> {
  try {
    return await settle(reply, unreached);
  } catch {
    return null;
  }
}
