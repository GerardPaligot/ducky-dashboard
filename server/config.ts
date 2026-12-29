import { homedir } from "node:os";

export const expandHome = (path: string, home = homedir()) =>
  path.replace(/^~\//, () => home + "/");

export const dbPath = expandHome(
  process.env.DUCKY_DB || "~/.ducky/projects.sqlite",
);
