import { homedir } from "node:os";
import { resolve } from "node:path";

export const expandHome = (path: string, home = homedir()) =>
  path.replace(/^~\//, () => home + "/");

// The checkout whose pull requests, tasks and global runs Ducky shows.
export const repository = resolve(
  expandHome(process.env.DUCKY_REPOSITORY || "."),
);

export const dbPath = expandHome(
  process.env.DUCKY_DB || "~/.ducky/projects.sqlite",
);
