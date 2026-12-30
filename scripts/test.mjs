// Runs every test, or only the named files: `npm test -- server/plans.test.ts`.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { startApart } from "../testing/live.ts";
import { testFiles } from "./choose.mjs";
import { full } from "./full.mjs";
import { root } from "./git.mjs";
import { guarded, limit as runLimit, resultOf } from "./guarded.mjs";
import { limit } from "./processes.mjs";
import { endWithStarter } from "./starter.mjs";
import { unlessPassed } from "./unless-passed.mjs";

endWithStarter();

// /usr/bin/git of Apple looks for the real Git at each call, which costs more than
// most calls. Without a real one, the tests use the PATH as it is.
function realGit() {
  if (process.platform !== "darwin") return [];
  try {
    const options = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
    const found = execFileSync("xcrun", ["--find", "git"], options).trim();
    return found ? [dirname(found)] : [];
  } catch {
    return [];
  }
}

const given = process.argv.slice(2);
const everything = !given.some((arg) => !arg.startsWith("-"));
const files = everything ? [...given, testFiles] : given;
// More files at once are hardly faster, and leave no core for the owner.
const together = Math.min(Math.max(availableParallelism() - 1, 1), 6);
// Only a full run needs its own folder, and plain Node takes time to load TypeScript.
const traces =
  everything && (await import("../testing/folder.ts")).folder("git-traces");

// For information. `testing/git.ts` has the files that can start Git.
function countGit() {
  const total = readdirSync(traces)
    .map((name) => readFileSync(join(traces, name), "utf8"))
    .reduce((sum, text) => sum + text.split(/^start /m).length - 1, 0);
  console.log(`Git processes: ${total}`);
}

async function run(hold) {
  const [command, args] = startApart(process.execPath, [
    ...["--import", "tsx"],
    // Also for a test file that forgets it.
    ...["--import", "./testing/setup.ts"],
    ...(limit
      ? ["spec", "./scripts/limit.mjs"].flatMap((reporter) => [
          "--test-reporter=" + reporter,
          "--test-reporter-destination=stdout",
        ])
      : []),
    ...["--test", `--test-concurrency=${together}`, ...files],
  ]);
  const end = await guarded({
    command,
    args,
    hold,
    seconds: everything ? runLimit : 0,
    env: {
      ...process.env,
      PATH: [...realGit(), process.env.PATH].join(delimiter),
      // The trace costs time, so only a full run has it.
      // Without the folder of a full run, tsx would leave its cache on the disk.
      ...(everything
        ? { DUCKY_GIT_TRACES: traces }
        : { TSX_DISABLE_CACHE: "1" }),
    },
  });
  if (everything) countGit();
  return resultOf(end);
}

if (!everything) await run(() => {});
// With an option, it can be some of the tests.
else await (given.length ? full : unlessPassed)("tests", run);
