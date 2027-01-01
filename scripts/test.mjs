// Runs every test, or only the named files: `npm test -- server/plans.test.ts`. With
// `--quick`, runs the quick tests.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { startApart } from "../testing/live.ts";
import { quickFiles, testFiles } from "./choose.mjs";
import { root } from "./git.mjs";
import { guarded, limit as runLimit, resultOf } from "./guarded.mjs";
import { limit } from "./processes.mjs";
import { endWithStarter } from "./starter.mjs";
import { option, unlessPassed } from "./unless-passed.mjs";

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

const quick = option("--quick");
const given = [...process.argv.slice(2), ...(quick ? quickFiles() : [])];
const everything = !given.some((arg) => !arg.startsWith("-"));
const files = everything ? [...given, testFiles] : given;
// More files at once are hardly faster, and leave no core for the owner.
const together = Math.min(Math.max(availableParallelism() - 1, 1), 6);
// Every run needs a folder for the empty database that each test copies.
const { folder } = await import("../testing/folder.ts");
const emptyDatabase = folder("empty-database");
const traces = everything && folder("git-traces");

// For information. `testing/git.ts` has the files that can start Git.
function countGit() {
  const total = readdirSync(traces)
    .map((name) => readFileSync(join(traces, name), "utf8"))
    .reduce((sum, text) => sum + text.split(/^start /m).length - 1, 0);
  console.log(`Git processes: ${total}`);
}

async function run() {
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
    seconds: everything ? runLimit : 0,
    env: {
      ...process.env,
      PATH: [...realGit(), process.env.PATH].join(delimiter),
      DUCKY_EMPTY_DATABASE: emptyDatabase,
      // The trace costs time, so only a full run has it.
      ...(everything && { DUCKY_GIT_TRACES: traces }),
    },
  });
  if (everything) countGit();
  return resultOf(end);
}

// With an option, it can be some of the tests.
if (given.length) await run();
else await unlessPassed("tests", run);
