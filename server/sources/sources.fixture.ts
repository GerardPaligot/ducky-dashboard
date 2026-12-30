import { setImmediate } from "node:timers/promises";
import { createSources } from "./sources.ts";
import { type FailureLog } from "./problems.ts";
import { type Read } from "./run.ts";

export const sourcesOf = (read: Read, log?: FailureLog) =>
  createSources(read, log);

// A known failure is not waited for: the next read goes on, and the one after has it.
export async function again<T>(read: () => Promise<T>) {
  await read();
  await setImmediate();
  return read();
}
