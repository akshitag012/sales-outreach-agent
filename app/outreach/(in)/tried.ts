import { unstable_rethrow } from "next/navigation";

/**
 * Runs a server action from a click. A dropped connection or an unexpected error becomes a message next to the button,
 * so the page, with whatever the user has typed, stays as it is.
 */
export async function tried<T extends object>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    // A redirect to the sign in page is thrown too.
    unstable_rethrow(e);
    return { error: "That did not go through. Check your connection and try again." };
  }
}
