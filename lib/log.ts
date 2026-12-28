/** For the server log. A database error quotes its parameters, which can be a client's words, so only its cause is kept. */
export function reasonForLog(e: unknown): string {
  const cause = (e as { cause?: unknown })?.cause;
  const msg = cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
  return msg.split("\nparams:")[0]!.slice(0, 500);
}
