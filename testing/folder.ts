import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";

// The one place where a test, a fixture or a proof gets a temporary folder. All those of
// a process are in one folder, which goes when the process ends. It is `TMPDIR` too, so
// what Ducky makes there goes with it.

// The name has the process that uses it.
const mark = /^ducky-tests-(\d+)-\w{6}$/;
const day = 86_400_000;

// A test can close a folder on purpose.
function open(path: string) {
  chmodSync(path, 0o700);
  for (const entry of readdirSync(path, { withFileTypes: true }))
    if (entry.isDirectory()) open(join(path, entry.name));
}

function remove(path: string) {
  const options = { recursive: true, force: true, maxRetries: 5 };
  try {
    rmSync(path, options);
  } catch {
    open(path);
    rmSync(path, options);
  }
}

function runs(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Of another user, but it runs.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

// A run that was killed left its folder. Another run can remove the same one meanwhile.
function sweep(parent: string) {
  for (const name of readdirSync(parent)) {
    const pid = name.match(mark)?.[1];
    if (!pid || runs(Number(pid))) continue;
    const path = join(parent, name);
    try {
      const found = lstatSync(path);
      if (found.isDirectory() && Date.now() - found.mtimeMs > day) remove(path);
    } catch {
      // The next run tries again.
    }
  }
}

// The name of the variable, for a test of what a command gets.
export const temporaryName = "TMPDIR";

const parent = realpathSync(tmpdir());
sweep(parent);
// Ducky makes its own folders in here.
export const temporary = mkdtempSync(
  join(parent, `ducky-tests-${process.pid}-`),
);
process.env[temporaryName] = temporary;
process.on("exit", () => remove(temporary));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    // Without this one, the signal ends the process and the folder stays. A process that
    // has more to do first has its own.
    if (process.listenerCount(signal) === 1)
      process.exit(128 + constants.signals[signal]);
  });

export const folder = (name: string) =>
  mkdtempSync(join(temporary, name + "-"));

// For a program that opens a socket in its temporary folder. The one of macOS is too long.
export function shortFolder() {
  const at = realpathSync("/tmp");
  sweep(at);
  const path = mkdtempSync(join(at, `ducky-tests-${process.pid}-`));
  const close = () => remove(path);
  process.on("exit", close);
  return {
    path,
    close() {
      process.off("exit", close);
      close();
    },
  };
}
