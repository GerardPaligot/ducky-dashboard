import { folder } from "../testing/folder.ts";
import { spawnSync } from "node:child_process";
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

// A small repository with these scripts, its own home, and a git that answers for it. Its
// npm records each command, and fails those that the test gives.
export function world() {
  const top = folder("scripts");
  const at = (name: string) => join(top, name);
  const app = at("app");
  const bin = at("bin");
  for (const path of [bin, at("home")]) mkdirSync(path);
  const command = (name: string, text: string) =>
    writeFileSync(join(bin, name), "#!/bin/sh\n" + text, { mode: 0o755 });
  const write = (name: string, text = "") => {
    const path = join(app, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  for (const from of ["scripts", "testing"])
    for (const name of readdirSync(join(root, from)))
      if (!name.includes(".test.") && !name.includes(".fixture."))
        cpSync(join(root, from, name), join(app, from, name));
  write("package.json", '{ "type": "module" }');
  mkdirSync(join(app, "node_modules"));
  symlinkSync(join(root, "node_modules/tsx"), join(app, "node_modules/tsx"));
  write(".git");
  const git = ({ changed = [] as string[], untracked = [] as string[] }) => {
    writeFileSync(at("changed"), changed.map((name) => name + "\0").join(""));
    writeFileSync(at("new"), untracked.map((name) => name + "\0").join(""));
  };
  git({});
  command(
    "git",
    `case "$*" in
  "merge-base HEAD origin/HEAD") echo ba5e0000 ;;
  "diff --name-only -z --no-renames ba5e0000") cat "${at("changed")}" ;;
  "ls-files -z --others --exclude-standard") cat "${at("new")}" ;;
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

  const { CI, NODE_TEST_CONTEXT, ...others } = process.env;
  const env = {
    ...others,
    HOME: at("home"),
    PATH: bin + ":" + process.env.PATH,
  };
  return {
    app,
    write,
    git,
    noGit: () => command("git", "exit 1\n"),
    npm,
    run: (script: string, args: string[], more: NodeJS.ProcessEnv = {}) =>
      spawnSync(process.execPath, [join(app, "scripts", script), ...args], {
        encoding: "utf8",
        env: { ...env, ...more },
      }),
    // The commands that npm got, without what is the same in each.
    ran: () =>
      (existsSync(at("log")) ? readFileSync(at("log"), "utf8") : "")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.replace("run --silent ", ""))
        .sort(),
  };
}
