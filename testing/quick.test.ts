import "./setup.ts";
import { world } from "../scripts/app.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

// What a quick test cannot do, as the code of a test.
const cases = {
  "opens a database": {
    database: `new DatabaseSync(":memory:").exec("select 1");`,
    hidden: `try { new DatabaseSync(":memory:").prepare("select 1"); } catch {}`,
    "database-closed": `new DatabaseSync(":memory:").close();`,
  },
  "starts a program": {
    program: `execFileSync("true");`,
    "program-later": `await new Promise((done) => spawn("true").on("exit", done));`,
    "program-promise": `await promisify(execFile)("true");`,
    "program-shell": `await promisify(exec)("true");`,
  },
  "starts a service": {
    service: `const server = createServer();
      await new Promise((done) => server.listen(0, "127.0.0.1", done));
      server.close();`,
    connection: `await new Promise((done) =>
      new Socket().on("error", done).connect(1, "127.0.0.1"));`,
    "service-udp": `const socket = createSocket("udp4");
      await new Promise((done) => socket.bind(0, "127.0.0.1", done));
      socket.close();`,
  },
  waits: {
    wait: `await new Promise((done) => setTimeout(done, 1));`,
    "wait-promise": `await sleep(1);`,
    "wait-promisify": `await promisify(setTimeout)(1);`,
    "wait-blocks": `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);`,
    "wait-later": `await Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1).value;`,
    "wait-scheduler": `await scheduler.wait(1);`,
    "wait-signal": `AbortSignal.timeout(1);`,
  },
};
const text = (code: string) => `import "../testing/setup.ts";
  import { exec, execFile, execFileSync, spawn } from "node:child_process";
  import { createSocket } from "node:dgram";
  import { createServer } from "node:http";
  import { Socket } from "node:net";
  import { DatabaseSync } from "node:sqlite";
  import { test } from "node:test";
  import { scheduler, setTimeout as sleep } from "node:timers/promises";
  import { promisify } from "node:util";
  test("does it", async (t) => { ${code} });`;
const all = Object.entries(cases).flatMap(([what, codes]) =>
  Object.entries(codes).map(([name, code]) => ({ what, name, code })),
);

test("A quick test that does more than call a function fails, and says what it did", () => {
  const f = world();
  for (const { name, code } of all)
    f.write(`server/${name}.quick.test.ts`, text(code));
  f.write("shared/rule.test.ts", text(cases.waits.wait));
  const { status, stdout, stderr } = f.run("test.mjs", []);
  assert.equal(status, 1);
  for (const { what, name } of [
    ...all.map(({ what, name }) => ({
      what,
      name: `server/${name}.quick.test.ts`,
    })),
    { what: "waits", name: "shared/rule.test.ts" },
  ])
    assert.ok(
      (stdout + stderr).includes(`${name} is a quick test, and it ${what}.`),
      name,
    );
  assert.match(stdout, RegExp(`fail ${all.length + 1}$`, "m"));
});

test("Simulated time passes, and another test can do everything", () => {
  const f = world();
  f.write(
    "server/time.quick.test.ts",
    text(`t.mock.timers.enable({ apis: ["setTimeout"] });
      let late = false;
      setTimeout(() => (late = true), 60_000);
      t.mock.timers.tick(60_000);
      if (!late) throw Error("It did not pass.");`),
  );
  for (const { name, code } of all)
    f.write(`server/${name}.test.ts`, text(code));
  const { status, stdout } = f.run("test.mjs", []);
  assert.equal(status, 0, stdout);
  assert.match(stdout, RegExp(`pass ${all.length + 1}$`, "m"));
});
