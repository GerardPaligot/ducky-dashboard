import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

// Each one is the text of a file that never ends.
const endless = {
  handles: `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`,
  // As a loop does, but without using a core.
  blocks: `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);`,
  waits: `import { execFileSync } from "node:child_process";
    execFileSync("sleep", ["60"], { stdio: "inherit" });`,
};
// It ends, but its output stays open.
const leaves = `import { spawn } from "node:child_process";
  spawn("sleep", ["10"], { detached: true, stdio: "inherit" }).unref();`;
// A good file must end within it, also on a busy machine.
const limit = { DUCKY_FILE_SECONDS: "4" };

test("A test file that does not end is stopped and named, and the others count", () => {
  const f = world();
  for (const [name, text] of Object.entries(endless))
    f.write(`server/${name}.test.ts`, text);
  f.write("server/good.test.ts");
  const { status, stdout, stderr } = f.run("test.mjs", [], limit);
  assert.equal(status, 1);
  const named = [...stderr.matchAll(/^(\S+) did not end after 4 s/gm)];
  assert.deepEqual(
    named.map(([, name]) => name).sort(),
    Object.keys(endless)
      .sort()
      .map((name) => `server/${name}.test.ts`),
  );
  assert.match(stdout, /pass 1$/m);
  assert.match(stdout, /fail 3$/m);
});

test("A test file that leaves a process with its output is named", () => {
  const f = world();
  f.write("server/leaves.test.ts", leaves);
  const { status, stderr } = f.run("test.mjs", [], {
    DUCKY_FILE_SECONDS: "1",
  });
  assert.notEqual(status, 0);
  assert.match(stderr, /^server\/leaves\.test\.ts did not end after 1 s/m);
});

test("A proof that does not end is stopped and named, and the others count", () => {
  const f = world();
  for (const [name, text] of Object.entries({ ...endless, leaves }))
    f.write(`proofs/${name}.mjs`, text);
  f.write("proofs/good.mjs");
  const { status, stdout } = f.run("proof.mjs", ["all"], limit);
  assert.equal(status, 1);
  assert.match(stdout, /^ok   good /m);
  for (const name of [...Object.keys(endless), "leaves"]) {
    assert.match(stdout, new RegExp(`^FAIL ${name} `, "m"));
    assert.match(stdout, new RegExp(`^${name} did not end after 4 s`, "m"));
  }
});

test("A slow test file is named, and only CI refuses it, after a second try", () => {
  const f = world();
  f.write(
    "server/slow.test.ts",
    `await new Promise((done) => setTimeout(done, 400));`,
  );
  f.write("server/good.test.ts");
  const slow = { DUCKY_SLOW_SECONDS: "0.1" };
  const named = /^Slow file: server\/slow\.test\.ts took \d+\.\d s, and/m;
  const bots = f.run("test.mjs", [], slow);
  assert.equal(bots.status, 0);
  assert.match(bots.stdout, named);
  assert.match(bots.stdout, /^ +\d+\.\d s  server\/good\.test\.ts$/m);
  // The file is slow in the second try too.
  const ci = f.run("test.mjs", ["--again"], { ...slow, ...limit });
  assert.equal(ci.status, 1);
  assert.match(ci.stdout, named);
  assert.match(ci.stderr, /^server\/slow\.test\.ts took .* in CI, and the/m);
  assert.equal(ci.stdout.match(/^ℹ tests /gm)?.length, 2);
  // It was slow once.
  f.write(
    "server/slow.test.ts",
    `import { existsSync, writeFileSync } from "node:fs";
    if (!existsSync("tried")) {
      writeFileSync("tried", "");
      await new Promise((done) => setTimeout(done, 3500));
    }`,
  );
  // This scene is not about a file that is stopped, and a busy machine starts Node slowly.
  const once = f.run("test.mjs", [], {
    ...{ DUCKY_SLOW_SECONDS: "1", DUCKY_FILE_SECONDS: "20" },
  });
  assert.equal(once.status, 0, once.stderr);
  assert.match(once.stdout, /so they run again alone/);
});
