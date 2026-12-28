// Runs every test, or only the named files: `npm test -- server/plans.test.ts`.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism, constants } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { startApart } from "../testing/live.ts";
import { testFiles } from "./choose.mjs";
import { full } from "./full.mjs";
import { root } from "./git.mjs";
import { limit, processes, stopTree } from "./processes.mjs";
import { unlessPassed } from "./unless-passed.mjs";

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

// Changes nothing for the test files. Their commands have it, also when the runner that
// started them is gone, as after Ctrl-C.
const mark = "--conditions=ducky-run-" + process.pid;

async function run() {
  const [command, args] = startApart(process.execPath, [
    ...[mark, "--import", "tsx"],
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
  const tests = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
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
  let stopped;
  // The folder goes after the tests that write in it.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
      stopped = signal;
      // A test file can ignore the signal, and the place in the queue is then free. All
      // the folders of a full run are in the one of this process.
      if (!everything) return tests.kill(signal);
      for (const { pid, command } of processes())
        if (command.includes(mark + " ")) stopTree(pid);
    });
  const [code, signal] = await once(tests, "exit");
  process.exitCode = stopped
    ? 128 + constants.signals[stopped]
    : (code ?? 128 + constants.signals[signal]);
  if (everything) countGit();
  if (stopped || signal) return "stopped";
  return code ? "failed" : "passed";
}

if (!everything) await run();
// With an option, it can be some of the tests.
else await (given.length ? full : unlessPassed)("tests", run);
