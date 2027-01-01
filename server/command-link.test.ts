import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { folder } from "../testing/folder.ts";
import { commandFolder, link, linkState, unlink } from "./command-link.ts";

function world() {
  const home = folder("home");
  const file = join(home, ".local/bin/ducky");
  const launcher = join(commandFolder(join(home, "projects.sqlite")), "ducky");
  return { home, file, launcher, PATH: `/usr/bin:${dirname(file)}/` };
}

test("The link is made, made again for another place, and removed", () => {
  const { home, file, launcher, PATH } = world();
  const path = "~/.local/bin/ducky";
  // Before the link is there, the setup already says what to add.
  assert.deepEqual(linkState(home, PATH), { path });
  assert.match(linkState(home, "/usr/bin").problem!, /npm run setup again/);
  assert.deepEqual(link(home, launcher, PATH), { path });
  assert.equal(readlinkSync(file), launcher);
  const other = launcher.replace("projects", "other");
  // What a run that was stopped left.
  symlinkSync(launcher, file + ".new");
  assert.deepEqual(link(home, other, PATH), { path });
  assert.equal(readlinkSync(file), other);
  assert.deepEqual(readdirSync(dirname(file)), ["ducky"]);
  const { line, problem } = link(home, other, "/usr/bin");
  assert.equal(line, 'export PATH="$HOME/.local/bin:$PATH"');
  // The page shows the line alone, to copy it.
  assert.ok(!problem!.includes("export"));
  unlink(home);
  assert.deepEqual(readdirSync(dirname(file)), []);
  unlink(home);
});

test("The owner reads the name of the file of their own shell", () => {
  const { home } = world();
  const fileFor = (shell: string, platform: string) =>
    /^Add this line to (.+), then run /.exec(
      linkState(home, "/usr/bin", shell, platform).problem!,
    )?.[1];
  for (const [shell, linux, mac = linux] of [
    // The Terminal of a Mac does not read .bashrc.
    ["/bin/bash", "~/.bashrc", "~/.bash_profile"],
    ["/opt/homebrew/bin/bash", "~/.bashrc", "~/.bash_profile"],
    ["/bin/zsh", "~/.zshrc"],
    ["/usr/bin/fish", "the profile of your shell"],
    ["", "the profile of your shell"],
  ]) {
    assert.equal(fileFor(shell, "linux"), linux, shell);
    assert.equal(fileFor(shell, "darwin"), mac, shell);
  }
});

test("The service names the file of the shell too, also on a computer that is not a Mac", () => {
  const { home } = world();
  const code = `import { linkState } from "./server/command-link.ts";
console.log(linkState(${JSON.stringify(home)}, "/usr/bin").problem);`;
  // As the service of Linux starts: it changes the words of the code.
  const problem = (SHELL?: string) =>
    execFileSync(
      process.execPath,
      [
        ...["--import", "tsx", "--import", "./server/says.ts"],
        ...["--input-type=module", "--eval", code],
      ],
      {
        cwd: join(import.meta.dirname, ".."),
        env: { PATH: process.env.PATH, HOME: home, SHELL },
        encoding: "utf8",
      },
    );
  assert.match(problem("/bin/zsh"), /^Add this line to ~\/\.zshrc, then /);
  const ofBash = process.platform === "darwin" ? "bash_profile" : "bashrc";
  const starts = (file: string) => `Add this line to ~/.${file}, then `;
  assert.ok(problem("/bin/bash").startsWith(starts(ofBash)));
  // Without the variable, it is the shell of the account.
  const own = basename(userInfo().shell ?? "");
  if (["bash", "zsh"].includes(own))
    assert.ok(problem().startsWith(starts(own === "bash" ? ofBash : "zshrc")));
});

test("Another program stays, and the owner hears of it", () => {
  for (const put of [
    (file: string) => writeFileSync(file, "mine"),
    (file: string) => symlinkSync("/opt/other/ducky", file),
    (file: string) => mkdirSync(file),
  ]) {
    const { home, file, launcher, PATH } = world();
    mkdirSync(dirname(file), { recursive: true });
    put(file);
    assert.match(link(home, launcher, PATH).problem!, /^Another program is/);
    unlink(home);
    assert.deepEqual(readdirSync(dirname(file)), ["ducky"]);
  }
});

test("A folder that cannot be written is a problem and no failure", () => {
  const { home, launcher } = world();
  writeFileSync(join(home, ".local"), "a file");
  assert.match(link(home, launcher).problem!, /could not write/);
  assert.equal(readFileSync(join(home, ".local"), "utf8"), "a file");
  assert.ok(!existsSync(launcher));
});
