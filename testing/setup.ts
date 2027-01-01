import childProcess from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { delimiter, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { folder } from "./folder.ts";
import { withGit } from "./git.ts";
import { apart } from "./live.ts";
import { isQuick, keepQuick } from "./quick.ts";

// Every test file imports this first. Only the files of `git.ts` can start Git. Another
// one fails when it does, also when the code hides the error.

// A release script that outlived its test once stopped the Ducky of the owner.
if (!apart())
  throw Error(
    "This test could reach the Ducky that runs on this Mac. Use npm test -- <file>.",
  );

const root = fileURLToPath(new URL("..", import.meta.url));
const file = relative(root, process.argv[1] ?? "");
const { env } = process;

type Options = { env?: NodeJS.ProcessEnv } | undefined;

// Adds these variables to a child that gets its own environment, which has neither the
// PATH nor the trace of this process.
function addToChildren(more: Record<string, string>) {
  const { prototype } = childProcess.ChildProcess as unknown as {
    prototype: { spawn(options: { envPairs?: string[] }): unknown };
  };
  const { spawn } = prototype;
  prototype.spawn = function (options) {
    const others = options.envPairs?.filter(
      (pair) => !(pair.split("=")[0] in more),
    );
    const added = Object.entries(more).map((pair) => pair.join("="));
    return spawn.call(this, {
      ...options,
      ...(others && { envPairs: [...others, ...added] }),
    });
  };
  for (const name of ["spawnSync", "execFileSync", "execSync"] as const) {
    const start = childProcess[name] as (...args: unknown[]) => unknown;
    const withMore = (...args: unknown[]) => {
      const options = args.at(-1) as Options;
      if (options?.env)
        args[args.length - 1] = {
          ...options,
          env: { ...options.env, ...more },
        };
      return start(...args);
    };
    Object.assign(childProcess, { [name]: withMore });
  }
  syncBuiltinESMExports();
}

// Puts programs first in the PATH that only write their call in a log, and fail. The file
// fails when one was called, also when the code hides the error.
function refuse(names: string[], says: string, first: string, last: string) {
  const bin = folder("no-" + names[0]);
  const log = join(bin, "log");
  for (const name of names)
    writeFileSync(
      join(bin, name),
      `#!/bin/sh\necho "start ${name} $*" >> "${log}"\necho "${says}" >&2\nexit 1\n`,
      { mode: 0o755 },
    );
  env.PATH = bin + delimiter + env.PATH;
  // Before the folder goes.
  process.prependListener("exit", () => {
    if (!existsSync(log)) return;
    const commands = [
      ...new Set(readFileSync(log, "utf8").match(/(?<=^start ).+/gm)),
    ];
    if (!commands.length) return;
    process.exitCode = 1;
    console.error(
      [
        first,
        ...commands.slice(0, 5).map((command) => "  " + command),
        last,
      ].join("\n"),
    );
  });
  return log;
}

// The computer of the owner can be a Linux one, with services of its own.
if (process.platform === "linux")
  refuse(
    ["systemctl", "loginctl"],
    "A test cannot reach the services of this account.",
    `${file} started a command of systemd:`,
    'Use the false one of deploy/linux.fixture.ts. Read "Quality" in .agents/docs/quality.md.',
  );

if (file in withGit) {
  // A full run counts the processes, those that Git starts itself too.
  if (env.DUCKY_GIT_TRACES)
    env.GIT_TRACE2 = join(env.DUCKY_GIT_TRACES, file.replaceAll("/", "__"));
  const settings = {
    // Maintenance works in the background, also in a folder that is being removed.
    "maintenance.auto": "false",
    // A rebase needs a name, and the computer of CI has none. Git never guesses one here,
    // so a test cannot pass only on a Mac.
    "user.name": "T",
    "user.email": "t@example.com",
    "user.useConfigOnly": "true",
  };
  env.GIT_CONFIG_COUNT = String(Object.keys(settings).length);
  for (const [i, [key, value]] of Object.entries(settings).entries()) {
    env["GIT_CONFIG_KEY_" + i] = key;
    env["GIT_CONFIG_VALUE_" + i] = value;
  }
} else {
  const log = refuse(
    ["git"],
    "A test cannot start Git.",
    `${file} started Git, and it is not in the list of testing/git.ts:`,
    'Use the repository in memory. Read "Git in the tests" in .agents/docs/quality.md.',
  );
  // Also finds a Git that the code starts by its path.
  env.GIT_TRACE2 = log;
  addToChildren({ GIT_TRACE2: log, GIT_TRACE2_BRIEF: "1" });
}
env.GIT_TRACE2_BRIEF = "1";

if (isQuick(file)) keepQuick(file);
