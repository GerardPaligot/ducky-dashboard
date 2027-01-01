// Runs every test, or only the named files: `npm test -- server/plans.test.ts`. With
// `--quick`, runs the quick tests.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { startApart } from "../testing/live.ts";
import { quickFiles, testFiles } from "./choose.mjs";
import { root } from "./git.mjs";
import { guarded, limit as runLimit, resultOf } from "./guarded.mjs";
import { limit } from "./processes.mjs";
import { slowMark } from "./say.mjs";
import { judge, table } from "./slow-files.mjs";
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
const timesFile = join(folder("times"), "times.json");
const slowFiles = "scripts/slow-files.json";
// The seconds that a test file can take, and three times as much in CI. Only a test of
// this script changes it.
const fileLimit = Number(process.env.DUCKY_SLOW_SECONDS) || 10;

// For information. `testing/git.ts` has the files that can start Git.
function countGit() {
  const total = readdirSync(traces)
    .map((name) => readFileSync(join(traces, name), "utf8"))
    .reduce((sum, text) => sum + text.split(/^start /m).length - 1, 0);
  console.log(`Git processes: ${total}`);
}

const toOutput = "--test-reporter-destination=stdout";
const isReporter = (arg) => arg.startsWith("--test-reporter=");
const reporters = [
  ...(given.some(isReporter) ? [] : ["spec"]),
  "./scripts/times.mjs",
  ...(limit ? ["./scripts/limit.mjs"] : []),
].flatMap((reporter) => ["--test-reporter=" + reporter, toOutput]);

// Each reporter needs a place as soon as there are two.
const withPlaces = given.some((arg) => arg.startsWith(toOutput.split("=")[0]))
  ? files
  : files.flatMap((arg) => (isReporter(arg) ? [arg, toOutput] : [arg]));

// Gives how it ended, and the seconds of each file.
async function start(together, files) {
  const [command, args] = startApart(process.execPath, [
    ...["--import", "tsx"],
    // Also for a test file that forgets it.
    ...["--import", "./testing/setup.ts"],
    ...reporters,
    ...["--test", `--test-concurrency=${together}`, ...files],
  ]);
  rmSync(timesFile, { force: true });
  const end = await guarded({
    command,
    args,
    seconds: everything ? runLimit : 0,
    env: {
      ...process.env,
      PATH: [...realGit(), process.env.PATH].join(delimiter),
      DUCKY_EMPTY_DATABASE: emptyDatabase,
      DUCKY_TIMES: timesFile,
      // The trace costs time, so only a full run has it.
      ...(everything && { DUCKY_GIT_TRACES: traces }),
    },
  });
  // A command that Node refuses runs no file.
  const times = existsSync(timesFile)
    ? JSON.parse(readFileSync(timesFile, "utf8"))
    : {};
  return { end, times };
}

// Names the slow files. CI refuses some, after a second try.
async function fast(times) {
  const look = () =>
    judge({
      times,
      limit: fileLimit,
      listed: JSON.parse(readFileSync(join(root, slowFiles), "utf8")),
      exists: (file) => existsSync(join(root, file)),
      ci: limit > 0,
    });
  if (everything) console.log(table(times));
  const { again } = look();
  if (again.length) {
    // Another file can have slowed it down.
    console.log("These files were slow, so they run again alone:");
    const { exitCode } = process;
    const second = await start(1, again);
    for (const [file, seconds] of Object.entries(second.times))
      times[file] = Math.min(times[file], seconds);
    process.exitCode ||= exitCode;
  }
  const { slow, problems } = look();
  for (const line of slow) console.log(slowMark + line);
  for (const line of problems) console.error(line);
  if (problems.length) process.exitCode ||= 1;
}

async function run() {
  const { end, times } = await start(together, withPlaces);
  if (everything) countGit();
  if (end.end === "ended") await fast(times);
  return process.exitCode && resultOf(end) === "passed"
    ? "failed"
    : resultOf(end);
}

// With an option, it can be some of the tests.
if (given.length) await run();
else await unlessPassed("tests", run);
