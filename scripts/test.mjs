// Runs every test, or only the named files: `npm test -- server/plans.test.ts`.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, constants, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

// A test can close a folder on purpose.
function unlock(folder) {
  chmodSync(folder, 0o700);
  for (const entry of readdirSync(folder, { withFileTypes: true }))
    if (entry.isDirectory()) unlock(join(folder, entry.name));
}

function remove(folder) {
  const options = { recursive: true, force: true, maxRetries: 5 };
  try {
    rmSync(folder, options);
  } catch {
    unlock(folder);
    rmSync(folder, options);
  }
}

const given = process.argv.slice(2);
const files = given.some((arg) => !arg.startsWith("-"))
  ? given
  : [...given, "{browser,deploy,server,shared}/**/*.test.ts"];
// More files at once are hardly faster, and leave no core for the owner.
const together = Math.min(Math.max(availableParallelism() - 1, 1), 6);
// Everything that this run leaves is in here, so nothing of another run is removed.
const folder = mkdtempSync(join(tmpdir(), "ducky-tests-"));
process.on("exit", () => remove(folder));

const tests = spawn(
  process.execPath,
  ["--import", "tsx", "--test", `--test-concurrency=${together}`, ...files],
  {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: [...realGit(), process.env.PATH].join(delimiter),
      TMPDIR: folder,
      // It works in the background, also in a folder that is being removed.
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "maintenance.auto",
      GIT_CONFIG_VALUE_0: "false",
    },
  },
);
// The folder goes after the tests that write in it.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => tests.kill(signal));
tests.on("exit", (code, signal) => {
  process.exitCode = code ?? 128 + constants.signals[signal];
});
