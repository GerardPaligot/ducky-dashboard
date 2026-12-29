import { createSources } from "./sources.ts";
import { type FailureLog } from "./problems.ts";
import { type Read } from "./run.ts";

// The sources of a Ducky that follows this repository.
export const sourcesOf = (
  read: Read,
  origin = "https://github.com/example/app.git",
  log?: FailureLog,
) => createSources(read, { originUrl: async () => origin }, log);
