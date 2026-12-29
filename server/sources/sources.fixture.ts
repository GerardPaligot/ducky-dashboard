import { createSources } from "./sources.ts";
import { type FailureLog } from "./problems.ts";
import { type Read } from "./run.ts";

export const sourcesOf = (read: Read, log?: FailureLog) =>
  createSources(read, log);
