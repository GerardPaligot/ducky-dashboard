import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import {
  existsSync,
  globSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

// Worktrees where a test and a proof say when they start and end, and wait to be let go.
function worktrees(...names: string[]) {
  const f = world();
  const path = (name: string) => JSON.stringify(join(f.top, name));
  const text = `
    import { appendFileSync, existsSync } from "node:fs";
    import { basename } from "node:path";
    const say = (word) =>
      appendFileSync(${path("order")}, word + " " + basename(process.cwd()) + "\\n");
    say("start");
    while (!existsSync(${path("go-")} + basename(process.cwd())))
      await new Promise((done) => setTimeout(done, 20));
    say("end");`;
  const places = names.map((name) => {
    const place = f.worktree(name);
    place.write("server/slow.test.ts", text);
    place.write("server/named.test.ts");
    // Two agents rarely check the same files.
    place.write("server/work.ts", name);
    place.write("proofs/slow.mjs", text);
    return {
      ...place,
      go: () => writeFileSync(join(f.top, "go-" + name), ""),
    };
  });
  const order = () => {
    const file = join(f.top, "order");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  const database = () =>
    new DatabaseSync(
      globSync(join(f.top, "home/.cache/ducky-checks/*/queue-1.sqlite"))[0],
    );
  return {
    ...f,
    places,
    database,
    order,
    // The run started when its test did.
    started: async (run: ReturnType<typeof f.start>) => {
      while (!order().includes("start")) {
        assert.equal(run.child.exitCode ?? run.child.signalCode, null);
        await new Promise((done) => setTimeout(done, 20));
      }
    },
    results: () =>
      database()
        .prepare("select place, kind, result from runs order by id")
        .all()
        .map(({ place, kind, result }) =>
          [basename(String(place)), kind, result].join(" "),
        ),
  };
}

test("Full runs of all worktrees work one at a time, in the order of arrival", async () => {
  const f = worktrees("one", "two", "three");
  const [one, two, three] = f.places;
  const first = one.start("test.mjs");
  await f.started(first);
  const second = two.start("test.mjs");
  await second.until(
    `Full run: waits for the tests in ${one.app}, which started at `,
  );
  const third = three.start("proof.mjs");
  await third.until(
    `Full run: waits for the tests in ${one.app}, which started at `,
  );
  // Named files do not wait.
  assert.equal(two.run("test.mjs", ["server/named.test.ts"]).status, 0);
  assert.equal(f.order(), "start one\n");
  one.go();
  await third.until(`Full run: waits for the tests in ${two.app}, which`);
  two.go();
  three.go();
  for (const run of [first, second, third]) assert.equal(await run.ended, 0);
  assert.equal(
    f.order(),
    "start one\nend one\nstart two\nend two\nstart three\nend three\n",
  );
  assert.deepEqual(f.results(), [
    "one tests passed",
    "two tests passed",
    "three proofs passed",
  ]);
});

test("A killed run gives its place, and one stopped while it waits leaves at once", async () => {
  const f = worktrees("one", "two", "three", "four");
  const [one, two, three, four] = f.places;
  const running = one.start("proof.mjs");
  await f.started(running);
  const waiting = [two, three, four].map((place) => place.start("test.mjs"));
  for (const run of waiting) await run.until("Full run: waits");
  const [killed, stopped, last] = waiting;
  stopped.child.kill("SIGINT");
  assert.equal(await stopped.ended, 130);
  assert.ok(f.results().includes("three tests stopped"));
  killed.child.kill("SIGKILL");
  running.child.kill("SIGKILL");
  four.go();
  assert.equal(await last.ended, 0);
  assert.deepEqual(f.results().sort(), [
    "four tests passed",
    "one proofs killed",
    "three tests stopped",
    "two tests killed",
  ]);
  // The proof of the killed run ends.
  one.go();
});

for (const [script, kind, name] of [
  ["test.mjs", "tests", "server/slow.test.ts"],
  ["proof.mjs", "proofs", "slow"],
])
  test(`The ${kind} of a stopped run stop before its place is free`, async () => {
    const f = worktrees("one");
    const [one] = f.places;
    // Like a file that does not end by itself.
    for (const file of ["server/slow.test.ts", "proofs/slow.mjs"])
      one.write(
        file,
        `process.on("SIGTERM", () => {});\n${readFileSync(join(one.app, file), "utf8")}`,
      );
    const run = one.start(script);
    await f.started(run);
    run.child.kill("SIGTERM");
    assert.equal(await run.ended, 143);
    assert.deepEqual(f.results(), [`one ${kind} stopped`]);
    one.go();
    // Longer than what was stopped would need to end.
    assert.equal(one.run(script, [name]).status, 0);
    assert.equal(f.order(), "start one\nstart one\nend one\n");
  });

test("A run from before a restart does not block, also when its number is used again", () => {
  const f = worktrees("one");
  const [one] = f.places;
  one.go();
  assert.equal(one.run("test.mjs", []).status, 0);
  // This process runs, but it started later.
  f.database()
    .prepare(
      "insert into runs (kind, place, pid, born, arrived, started) values ('tests', 'old', ?, 1, 1, 1)",
    )
    .run(process.pid);
  one.write("server/work.ts", "more");
  const { status, stdout } = one.run("test.mjs", []);
  assert.equal(status, 0);
  assert.doesNotMatch(stdout, /Full run/);
});

test("`--now`, CI and a release do not wait", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  const first = one.start("test.mjs");
  await f.started(first);
  two.go();
  const now = two.run("test.mjs", ["--now"]);
  assert.equal(now.status, 0);
  assert.match(now.stdout, /Full run: does not wait for the tests in \S+one\./);
  rmSync(join(two.app, "server/slow.test.ts"));
  const quiet = [two.run("test.mjs", [], { CI: "true" })];
  rmSync(join(two.app, ".git"));
  quiet.push(two.run("test.mjs", []));
  for (const { status, stdout } of quiet) {
    assert.equal(status, 0);
    assert.doesNotMatch(stdout, /Full run/);
  }
  assert.deepEqual(f.results(), ["one tests ", "two tests passed"]);
  one.go();
  await first.ended;
});

test("A run that waited too long starts, and says so", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  const first = one.start("test.mjs");
  await f.started(first);
  two.write(
    "scripts/patient.mjs",
    `import { takeTurn } from "./queue.mjs";
     await takeTurn("proofs", { patience: 1 });
     console.log("Started");`,
  );
  const { stdout } = two.run("patient.mjs", []);
  assert.match(
    stdout,
    /waits for the tests .*\n.*waited .* for the tests in \S+one, and starts anyway\.\nStarted\n$/,
  );
  one.go();
  await first.ended;
});

test("Without a usable queue, a run says so and starts", () => {
  const f = worktrees("one");
  const [one] = f.places;
  one.go();
  writeFileSync(join(f.top, "home/.cache"), "");
  const { status, stdout } = one.run("test.mjs", []);
  assert.equal(status, 0);
  assert.match(stdout, /^Full run: cannot use the queue/m);
});
