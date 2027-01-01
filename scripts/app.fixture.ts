import { folder } from "../testing/folder.ts";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const list = (names: string[]) => names.map((name) => name + "\0").join("");

// A small repository with these scripts, its own home, and a git that answers for it. Its
// npm records each command, and fails those that the test gives. A worktree whose .git has
// the path of a folder is of another clone, with its Git in that folder.
export function world() {
  const top = folder("scripts");
  const at = (name: string) => join(top, name);
  for (const name of ["bin", "home", "repository"]) mkdirSync(at(name));
  const command = (name: string, text: string) =>
    writeFileSync(at("bin/" + name), "#!/bin/sh\n" + text, { mode: 0o755 });
  const git = ({ changed = [] as string[], untracked = [] as string[] }) => {
    writeFileSync(at("changed"), list(changed));
    writeFileSync(at("new"), list(untracked));
  };
  // The default branch is merged into this one, without a commit yet.
  const merging = () => writeFileSync(at("merging"), "");
  git({});
  command(
    "git",
    `case "$*" in
  "merge-base HEAD origin/HEAD") [ -e "${at("merging")}" ] && echo 01d00000 || echo ba5e0000 ;;
  "merge-base origin/HEAD HEAD MERGE_HEAD") echo ba5e0000 ;;
  "rev-parse --verify --quiet MERGE_HEAD") [ -e "${at("merging")}" ] ;;
  "diff --name-only -z --no-renames ba5e0000") cat "${at("changed")}" ;;
  "ls-files -z --others --exclude-standard") cat "${at("new")}" ;;
  "rev-parse --path-format=absolute --git-common-dir")
    if [ -s .git ]; then mkdir -p "$(cat .git)" && cat .git; else echo "${at("repository")}"; fi ;;
  "ls-files -z --cached --others --exclude-per-directory=.gitignore")
    find . \\( -name node_modules -o -name .git \\) -prune -o \\( -type f -o -type l \\) -print0 ;;
  *) exit 1 ;;
esac
`,
  );
  const npm = (failing: string[] = []) =>
    command(
      "npm",
      `echo "$*" >> "${at("log")}"
case " ${failing.join(" ")} " in
  *" $3 "*) echo "Problem in $3" >&2; exit 2 ;;
esac
`,
    );
  npm();

  // What npm and CI give to these tests is not for the runs that they start.
  const {
    CI,
    DUCKY_CHECK,
    DUCKY_FILE_SECONDS,
    NODE_TEST_CONTEXT,
    npm_lifecycle_event,
    ...others
  } = process.env;
  const env = {
    ...others,
    HOME: at("home"),
    PATH: at("bin") + ":" + process.env.PATH,
  };

  function worktree(name: string) {
    const app = at(name);
    const write = (name: string, text = "") => {
      const path = join(app, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    };
    for (const from of ["scripts", "testing"])
      for (const name of readdirSync(join(root, from)))
        if (!name.includes(".test.") && !name.includes(".fixture."))
          cpSync(join(root, from, name), join(app, from, name));
    write(".git");
    write("package.json", '{ "type": "module" }');
    write("scripts/slow-files.json", "{}");
    write("node_modules/.package-lock.json", "{}");
    symlinkSync(join(root, "node_modules/tsx"), join(app, "node_modules/tsx"));
    const command = (script: string, args: string[]) => [
      join(app, "scripts", script),
      ...args,
    ];
    return {
      app,
      write,
      run: (script: string, args: string[], more: NodeJS.ProcessEnv = {}) =>
        spawnSync(process.execPath, command(script, args), {
          cwd: app,
          encoding: "utf8",
          env: { ...env, ...more },
          // A run that never ends.
          timeout: 60_000,
        }),
      // For a run that the test looks at before its end. A failed test leaves it, so
      // it has a time limit.
      start(script: string, args: string[] = [], more: NodeJS.ProcessEnv = {}) {
        const child = spawn(process.execPath, command(script, args), {
          cwd: app,
          env: { ...env, ...more },
          timeout: 30_000,
        });
        let output = "";
        for (const stream of [child.stdout, child.stderr])
          stream.on("data", (part) => (output += part));
        const ended = new Promise<number | null>((done) =>
          child.on("close", done),
        );
        return {
          child,
          ended,
          output: () => output,
          // Fails at the end of the run, so a line that never comes does not block.
          until: (text: string) =>
            new Promise<void>((done, fail) => {
              const look = () => output.includes(text) && done();
              for (const stream of [child.stdout, child.stderr])
                stream.on("data", look);
              look();
              ended.then(() => fail(Error(`No "${text}" in: ${output}`)));
            }),
        };
      },
    };
  }

  return {
    ...worktree("app"),
    top,
    worktree,
    git,
    merging,
    noGit: () => command("git", "exit 1\n"),
    command,
    npm,
    // The commands that npm got, without what is the same in each.
    ran: () =>
      (existsSync(at("log")) ? readFileSync(at("log"), "utf8") : "")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.replace("run --silent ", ""))
        .sort(),
  };
}
