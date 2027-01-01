import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { folder } from "../../testing/folder.ts";
import { readLines } from "./lines.ts";

// The programs that the guide gives to copy. Each one works here only in a temporary folder,
// with a `gh` that is invented.

const example = (name: string) =>
  fileURLToPath(new URL("../../docs/examples/" + name, import.meta.url));

function run(command: string, args: string[], env: Record<string, string>) {
  const { status, stderr, stdout } = spawnSync(command, args, {
    encoding: "utf8",
    env,
    timeout: 20_000,
  });
  return { status, stderr, stdout };
}

const markdown = (...args: string[]) =>
  run(process.execPath, [example("markdown-list.mjs"), ...args], {});

test("The example of a Markdown file lists its tasks and marks only one as done", () => {
  const at = folder("markdown");
  const file = join(at, "list.md");
  const text = [
    "# A list",
    "",
    "- [ ] a1 Fix the total",
    "- [x] a2 Name the `file`",
    "  * [ ] a10  Show [a link](https://example.com)  ",
    "- [ ] alone",
    "Some text",
    "- [ ] b1 One\r",
    "- [ ] b1 Two",
    "",
  ].join("\n");
  writeFileSync(file, text, { mode: 0o600 });
  const { status, stderr, stdout } = markdown(file, "list");
  assert.equal(status, 0);
  const { rows, skipped } = readLines(stdout, stderr);
  assert.deepEqual(rows, [
    { id: "a1", title: "Fix the total", state: "open" },
    { id: "a2", title: "Name the `file`", state: "done" },
    {
      ...{ id: "a10", state: "open" },
      title: "Show [a link](https://example.com)",
    },
    { id: "b1", title: "One", state: "open" },
  ]);
  assert.equal(skipped.count, 1);

  // Through a link, which stays one.
  const link = join(at, "link.md");
  symlinkSync(file, link);
  assert.equal(markdown(link, "done", "a10").status, 0);
  assert.equal(readFileSync(file, "utf8"), text.replace("[ ] a10", "[x] a10"));
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(at).sort(), ["link.md", "list.md"]);

  // Again is no failure, and nothing else is ever changed.
  const before = readFileSync(file, "utf8");
  assert.equal(markdown(file, "done", "a10").status, 0);
  for (const id of ["a", "b1", ".*", "$(touch x)", "--help"]) {
    const refused = markdown(file, "done", id);
    assert.equal(refused.status, 1, id);
    assert.notEqual(refused.stderr, "");
  }
  assert.equal(markdown(file, "done").status, 1);
  assert.equal(markdown(join(at, "missing.md"), "list").status, 1);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("The example of GitHub Issues asks for the open ones, and closes only a number", () => {
  const at = folder("issues");
  const bin = join(at, "bin");
  const log = join(at, "log");
  mkdirSync(bin);
  // Prints each argument on its own line.
  const gh = join(bin, "gh");
  const line = JSON.stringify({ id: "7", title: "Fix the total" });
  const answers = `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\n[ "$2" = list ] && echo '${line}'\nexit 0\n`;
  writeFileSync(gh, answers);
  chmodSync(gh, 0o700);
  const issues = (...args: string[]) => {
    writeFileSync(log, "");
    const result = run(
      "/bin/sh",
      [example("github-issues.sh"), "example/app", "to do", ...args],
      { PATH: `${bin}:/usr/bin:/bin` },
    );
    const asked = readFileSync(log, "utf8").split("\n").slice(0, -1);
    return { ...result, asked };
  };
  const listed = issues("list");
  assert.equal(listed.status, 0);
  assert.deepEqual(readLines(listed.stdout, listed.stderr).rows, [
    { id: "7", title: "Fix the total" },
  ]);
  assert.deepEqual(listed.asked.slice(0, 10), [
    ...["issue", "list", "--repo", "example/app", "--label", "to do"],
    ...["--state", "open", "--limit", "1001"],
  ]);

  // As many as the limit lets through. Ducky refuses them all, and never a part.
  writeFileSync(
    gh,
    `#!/bin/sh\nwhile [ "$1" != --limit ]; do shift; done\nseq "$2" | sed 's/.*/{"id":"&","title":"One"}/'\n`,
  );
  const many = issues("list");
  assert.throws(() => readLines(many.stdout, many.stderr), {
    reason: "It gave more than 1,000 tasks.",
  });
  writeFileSync(gh, answers);

  const closed = issues("done", "7");
  assert.equal(closed.status, 0);
  assert.deepEqual(closed.asked, [
    ...["issue", "close", "7", "--repo", "example/app"],
  ]);
  for (const id of [
    "",
    "7;touch x",
    "--help",
    "https://example.com/7",
    "7 8",
  ]) {
    const refused = issues("done", id);
    assert.equal(refused.status, 1, id);
    assert.deepEqual(refused.asked, []);
  }
  assert.equal(issues("other").status, 1);
});
