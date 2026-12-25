import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { repository } from "../config.ts";

export type Read = (command: string, args: string[]) => Promise<unknown>;

const vitals = join(homedir(), ".agents/skills/android-vitals");
const execute = promisify(execFile);

export const run: Read = async (command, args) => {
  const { stdout } = await execute(command, args, {
    cwd: command === "uv" ? vitals : repository,
    timeout: 18000,
    maxBuffer: 8388608,
    encoding: "utf8",
    env: {
      ...process.env,
      GH_PROMPT_DISABLED: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
    },
  });
  // Some commands, such as gh pr merge, print nothing when they work.
  return command === "git" || !stdout.trim()
    ? stdout.trim()
    : JSON.parse(stdout);
};
