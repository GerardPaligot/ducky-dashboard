import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createVariables } from "./variables.ts";

// A pretend login shell. `profile` runs before the command that Ducky gives.
function pretend(profile: string, env: NodeJS.ProcessEnv = {}, limits = {}) {
  const home = folder("shell");
  const shell = join(home, "shell");
  const asked = join(home, "asked");
  const write = (text: string) =>
    writeFileSync(
      shell,
      `#!/bin/sh\necho "$1 $2 $3" >> '${asked}'\n${text}\neval "$4"\n`,
      { mode: 0o755 },
    );
  write(profile);
  const notes: string[] = [];
  const variables = createVariables({
    ...{ prefix: "SAMPLE_", token: "SAMPLE_TOKEN", env, shell, limits },
    note: (text) => notes.push(text),
  });
  const count = () =>
    existsSync(asked)
      ? readFileSync(asked, "utf8").trim().split("\n").length
      : 0;
  return { ...variables, home, asked, count, env, notes, write };
}

const failed = ["The login shell did not give its variables"];

test("Only the variables with the prefix are taken, whatever the profile prints", async () => {
  const s = pretend(
    `echo 'Welcome {"SAMPLE_TOKEN":"wrong"}'; echo "$4"
export SAMPLE_TOKEN='it is "secret"' SAMPLE_OTHER=2 PRIVATE=3; trap 'echo Bye' EXIT`,
  );
  // Calls at the same time share one shell.
  const [first, second] = await Promise.all([s.read(), s.read()]);
  assert.deepEqual(first, {
    SAMPLE_TOKEN: 'it is "secret"',
    SAMPLE_OTHER: "2",
  });
  assert.deepEqual(second, first);
  await s.read();
  assert.equal(readFileSync(s.asked, "utf8"), "-i -l -c\n");
  assert.deepEqual(s.notes, []);
});

test("The variables of Ducky win, and no other command inherits them", async () => {
  const profile = "export SAMPLE_TOKEN=shell SAMPLE_OTHER=shell";
  const some = pretend(profile, { SAMPLE_OTHER: "own", KEPT: "1" });
  assert.deepEqual(some.env, { KEPT: "1" });
  assert.deepEqual(await some.read(), {
    ...{ SAMPLE_TOKEN: "shell", SAMPLE_OTHER: "own" },
  });
  const blank = pretend(profile, { SAMPLE_TOKEN: " " });
  await blank.read();
  assert.equal(blank.count(), 1);
  const all = pretend(profile, { SAMPLE_TOKEN: "own" });
  assert.deepEqual(await all.read(), { SAMPLE_TOKEN: "own" });
  assert.equal(all.count(), 0);
});

test("A shell that gives nothing is stopped, and what it printed is in no note", async () => {
  for (const [profile, limits] of [
    ["echo private; exec sleep 60", { time: 200 }],
    ["echo private; exit 1", {}],
    ["yes private", { output: 1000 }],
  ] as const) {
    const s = pretend(profile, { SAMPLE_OTHER: "own" }, limits);
    assert.deepEqual(await s.read(), { SAMPLE_OTHER: "own" }, profile);
    assert.deepEqual(s.notes, failed, profile);
  }
  const notes: string[] = [];
  const absent = createVariables({
    ...{ prefix: "SAMPLE_", token: "SAMPLE_TOKEN", env: {} },
    shell: join(folder("shell"), "absent"),
    note: (text) => notes.push(text),
  });
  assert.deepEqual(await absent.read(), {});
  assert.deepEqual(notes, failed);
});

test("A program that the profile left behind ends too, and nothing waits for it", async () => {
  const s = pretend(
    `export SAMPLE_TOKEN=1; sleep 60 & echo $! > "$(dirname "$0")/left"`,
  );
  const start = Date.now();
  assert.deepEqual(await s.read(), { SAMPLE_TOKEN: "1" });
  assert.ok(Date.now() - start < 9000);
  const left = Number(readFileSync(join(s.home, "left"), "utf8"));
  const runs = () => {
    try {
      return process.kill(left, 0);
    } catch {
      return false;
    }
  };
  for (let i = 0; runs() && i < 100; i++) await sleep(20);
  assert.ok(!runs());
});

test("Another try asks the shell once a minute, and says if something changed", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const s = pretend("export SAMPLE_TOKEN=old");
  await s.read();
  s.write("export SAMPLE_TOKEN=new");
  assert.equal(await s.again(), false);
  assert.equal(s.count(), 1);
  t.mock.timers.tick(60_000);
  assert.deepEqual(await Promise.all([s.again(), s.again()]), [true, true]);
  assert.equal(s.count(), 2);
  assert.deepEqual(await s.read(), { SAMPLE_TOKEN: "new" });
  t.mock.timers.tick(60_000);
  assert.equal(await s.again(), false);
  assert.equal(s.count(), 3);
});
