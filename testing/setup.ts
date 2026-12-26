import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { folder } from "./folder.ts";
import { withGit } from "./git.ts";

// Every test file imports this first. Only the files of `git.ts` can start Git. Another
// one fails when it does, also when the code hides the error.

const root = fileURLToPath(new URL("..", import.meta.url));
const file = relative(root, process.argv[1] ?? "");
const { env } = process;

if (file in withGit) {
  // A full run counts the processes, those that Git starts itself too.
  if (env.DUCKY_GIT_TRACES)
    env.GIT_TRACE2 = join(env.DUCKY_GIT_TRACES, file.replaceAll("/", "__"));
  // Maintenance works in the background, also in a folder that is being removed.
  env.GIT_CONFIG_COUNT = "1";
  env.GIT_CONFIG_KEY_0 = "maintenance.auto";
  env.GIT_CONFIG_VALUE_0 = "false";
} else {
  const bin = folder("no-git");
  const log = join(bin, "log");
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\necho "start git $*" >> "${log}"\necho "A test cannot start Git." >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  env.PATH = bin + delimiter + env.PATH;
  // Also finds a Git that the code starts by its path.
  env.GIT_TRACE2 = log;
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
        `${file} started Git, and it is not in the list of testing/git.ts:`,
        ...commands.slice(0, 5).map((command) => "  " + command),
        'Use the repository in memory. Read "Git in the tests" in .agents/docs/quality.md.',
      ].join("\n"),
    );
  });
}
env.GIT_TRACE2_BRIEF = "1";
