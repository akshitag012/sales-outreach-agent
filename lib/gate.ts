/** Lets work through at most `n` pieces at a time, in the order it arrives. */
export function gate(n: number) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    // The one that finishes hands its place over, so `busy` stays the same.
    if (busy >= n) await new Promise<void>((go) => waiting.push(go));
    else busy++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else busy--;
    }
  };
}
export type Gate = ReturnType<typeof gate>;
