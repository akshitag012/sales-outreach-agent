/** For the server log. A database error quotes its parameters, which can be a client's words, so only its cause is kept. */
export function reasonForLog(e: unknown): string {
  const cause = (e as { cause?: unknown })?.cause;
  const msg = cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
  return msg.split("\nparams:")[0]!.slice(0, 500);
}

/**
 * What a change that failed says to the user. The database's own message repeats what was typed, and the query. Such an
 * error is known by its shape: a build can hold two copies of Drizzle, and `instanceof` then misses the errors of the other.
 */
export function problemOf(e: unknown): string {
  if (!(e instanceof Error && "query" in e && "params" in e)) return (e as Error).message;
  console.error("A change was not saved.", reasonForLog(e));
  return "This could not be saved. Try again in a minute.";
}
