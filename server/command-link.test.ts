import "../testing/setup.ts";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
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
