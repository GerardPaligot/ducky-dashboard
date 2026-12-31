import { type Times } from "./times.ts";

// The waits between two tries, longer after each failure. The random part keeps several
// computers from coming back at the same moment.
export function createRetry({ waits, beat }: Pick<Times, "waits" | "beat">) {
  let failures = 0;
  let openedAt: number | undefined;
  return {
    opened() {
      openedAt = Date.now();
    },
    next() {
      // One that ends at once did not work. Two copies of a key would else take the place of
      // each other without a pause.
      if (openedAt !== undefined && Date.now() - openedAt >= beat) failures = 0;
      openedAt = undefined;
      const wait = waits[Math.min(failures++, waits.length - 1)];
      return wait * (0.75 + Math.random() * 0.25);
    },
  };
}
