import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
import { setTimeout as sleep } from "node:timers/promises";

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
      { timeout: 5000 },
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
  // It says how many are before it, and again when one has ended.
  assert.match(second.output(), /\. 1 full run is before this one\.$/m);
  assert.match(third.output(), /\. 2 full runs are before this one\.$/m);
  // Named files do not wait.
  assert.equal(two.run("test.mjs", ["server/named.test.ts"]).status, 0);
  assert.equal(f.order(), "start one\n");
  one.go();
  await third.until(`Full run: waits for the tests in ${two.app}, which`);
  await third.until(". 1 full run is before this one.");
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
  // The next run sees that both work.
  assert.deepEqual(
    f.database().prepare("select place from runs where started > 0").all()
      .length,
    2,
  );
  assert.match(
    now.stdout,
    /^Full run: does not wait for the tests in \S+one\. Both work at the same time, so failures can come from this\.$/m,
  );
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

// Waits for its turn, looking often.
const patient = `import { takeTurn } from "./queue.mjs";
  await takeTurn("proofs", { every: 50 });
  console.log("Started");`;

test("A run that waits for a long time still does not start", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  const first = one.start("test.mjs");
  await f.started(first);
  two.write("scripts/patient.mjs", patient);
  const second = two.start("patient.mjs");
  await second.until("Full run: waits");
  await sleep(3000);
  assert.doesNotMatch(second.output(), /Started/);
  one.go();
  assert.equal(await first.ended, 0);
  assert.equal(await second.ended, 0);
  assert.match(second.output(), /^Started$/m);
});

test("Full runs of two clones do not work at the same time", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  two.write(".git", join(f.top, "another"));
  const first = one.start("test.mjs");
  await f.started(first);
  const second = two.start("test.mjs");
  await second.until(`Full run: waits for the tests in ${one.app}, which`);
  one.go();
  two.go();
  assert.equal(await first.ended, 0);
  assert.equal(await second.ended, 0);
  assert.equal(f.order(), "start one\nend one\nstart two\nend two\n");
  // Each clone still has the file that its old scripts read.
  assert.equal(
    globSync(join(f.top, "home/.cache/ducky-checks/*/queue-1.sqlite")).length,
    2,
  );
});

for (const [script, kind] of [
  ["test.mjs", "tests"],
  ["proof.mjs", "proofs"],
])
  test(`A full run of the ${kind} that works too long is stopped, and the next one starts`, async () => {
    const f = worktrees("one", "two");
    const [one, two] = f.places;
    const first = one.start(script, [], { DUCKY_RUN_SECONDS: "2" });
    await f.started(first);
    two.go();
    const second = two.start(script);
    assert.equal(await first.ended, 124);
    assert.match(
      first.output(),
      /^Full run: stopped after 2 seconds, with everything that it started\.$/m,
    );
    assert.equal(await second.ended, 0);
    assert.deepEqual(f.results(), [
      `one ${kind} stopped`,
      `two ${kind} passed`,
    ]);
    assert.equal(f.order(), "start one\nstart two\nend two\n");
  });

// The scripts of before know only the file of the repository.
function oldRun(
  f: ReturnType<typeof worktrees>,
  { started = null as number | null, arrived = 1, place = "old" },
) {
  if (!existsSync(join(f.top, "home/.cache"))) {
    const [one] = f.places;
    one.write("server/slow.test.ts");
    assert.equal(one.run("test.mjs", []).status, 0);
  }
  const old = spawn("sleep", ["30"], { stdio: "ignore" });
  f.database()
    .prepare(
      "insert into runs (kind, place, pid, arrived, started) values ('tests', ?, ?, ?, ?)",
    )
    .run(place, old.pid!, arrived, started);
  return old;
}

test("The run that works comes before those that wait, and each change is said", async () => {
  const f = worktrees("one");
  const [one] = f.places;
  const waits = oldRun(f, { place: "waits" });
  const works = oldRun(f, { place: "works", arrived: 2, started: Date.now() });
  one.write("scripts/patient.mjs", patient);
  const next = one.start("patient.mjs");
  await next.until(". 2 full runs are before this one.");
  waits.kill();
  await next.until(". 1 full run is before this one.");
  await sleep(300);
  works.kill();
  assert.equal(await next.ended, 0);
  const said = next.output().match(/waits for the tests in \w+/g);
  assert.deepEqual(said, Array(2).fill("waits for the tests in works"));
});

test("A run also waits for a later one that did not wait", async () => {
  const f = worktrees("one");
  const [one] = f.places;
  const first = oldRun(f, { started: Date.now() });
  one.write("scripts/patient.mjs", patient);
  const next = one.start("patient.mjs");
  await next.until("waits for the tests in old, ");
  const later = oldRun(f, { place: "later", arrived: 2, started: Date.now() });
  first.kill();
  await next.until("waits for the tests in later, ");
  later.kill();
  assert.equal(await next.ended, 0);
});

test("A new run waits for one of the old scripts", async () => {
  const f = worktrees("one");
  const [one] = f.places;
  const old = oldRun(f, { started: Date.now() });
  const next = one.start("test.mjs", ["--again"]);
  await next.until("Full run: waits for the tests in old, which started at ");
  await sleep(1500);
  assert.equal(next.child.exitCode, null);
  assert.doesNotMatch(next.output(), /30 minutes/);
  old.kill();
  assert.equal(await next.ended, 0);
});

test("A run that waits for a very long one says once what to do", async () => {
  const f = worktrees("one");
  const [one] = f.places;
  const old = oldRun(f, { started: Date.now() - 31 * 60_000 });
  one.write("scripts/patient.mjs", patient);
  const next = one.start("patient.mjs");
  const text =
    "Full run: the tests in old work for more than 30 minutes. If they hang, their owner can stop them. --now does not wait.\n";
  await next.until(text);
  await sleep(500);
  assert.equal(next.output().split(text).length, 2);
  old.kill();
  assert.equal(await next.ended, 0);
});

test("The same run is named once, also when its guard gets its place", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  const first = one.start("test.mjs");
  await f.started(first);
  // The time of a Mac that slept does not count, so nobody has to stop this run.
  for (const name of ["queue.sqlite", "*/queue-1.sqlite"]) {
    const [file] = globSync(join(f.top, "home/.cache/ducky-checks", name));
    new DatabaseSync(file, { timeout: 5000 })
      .prepare("update runs set started = ?")
      .run(Date.now() - 31 * 60_000);
  }
  two.write("scripts/patient.mjs", patient);
  const next = two.start("patient.mjs");
  await next.until("Full run: waits");
  one.go();
  assert.equal(await first.ended, 0);
  assert.equal(await next.ended, 0);
  assert.match(next.output(), /^Full run: waits .*\nStarted\n$/);
});

test("A change of the process of a run is not said again", async () => {
  const f = worktrees("one");
  const [one] = f.places;
  const old = oldRun(f, { started: Date.now() });
  const other = spawn("sleep", ["30"], { stdio: "ignore" });
  one.write("scripts/patient.mjs", patient);
  const next = one.start("patient.mjs");
  await next.until("Full run: waits");
  f.database()
    .prepare("update runs set pid = ? where pid = ?")
    .run(other.pid!, old.pid!);
  await sleep(500);
  old.kill();
  other.kill();
  assert.equal(await next.ended, 0);
  assert.match(next.output(), /^Full run: waits .*\nStarted\n$/);
});

test("An old run sees that a new one works, and its guard has the place", async () => {
  const f = worktrees("one");
  const [one] = f.places;
  const run = one.start("test.mjs");
  await f.started(run);
  const [row] = f
    .database()
    .prepare("select pid, started, ended from runs")
    .all();
  assert.ok(row.started);
  assert.equal(row.ended, null);
  assert.notEqual(row.pid, run.child.pid);
  process.kill(Number(row.pid), 0);
  one.go();
  assert.equal(await run.ended, 0);
  assert.deepEqual(f.results(), ["one tests passed"]);
});

test("After a killed run, the next one starts when its tests are gone", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  const pid = join(f.top, "pid");
  one.write(
    "server/slow.test.ts",
    `import { writeFileSync } from "node:fs";
     process.on("SIGTERM", () => {});
     setTimeout(() => {}, 40_000);
     writeFileSync(${JSON.stringify(pid)}, String(process.pid));`,
  );
  two.write(
    "server/slow.test.ts",
    `import { readFileSync } from "node:fs";
     try {
       process.kill(Number(readFileSync(${JSON.stringify(pid)}, "utf8")), 0);
       console.log("It still runs");
     } catch {}`,
  );
  const first = one.start("test.mjs");
  while (!existsSync(pid) || !readFileSync(pid, "utf8")) await sleep(20);
  const second = two.start("test.mjs");
  await second.until("Full run: waits");
  first.child.kill("SIGKILL");
  assert.equal(await second.ended, 0);
  assert.doesNotMatch(second.output(), /It still runs/);
  assert.deepEqual(f.results(), ["one tests killed", "two tests passed"]);
});

test("`--now` says that the other run still waits", async (t) => {
  const f = worktrees("one", "two", "three");
  const [one, two, three] = f.places;
  const old = oldRun(f, { started: Date.now() });
  const waiting = two.start("test.mjs");
  await waiting.until("Full run: waits");
  // The first one ended, and the second did not look yet.
  t.after(() => waiting.child.kill("SIGCONT"));
  waiting.child.kill("SIGSTOP");
  old.kill();
  await new Promise((done) => old.on("exit", done));
  three.go();
  const { stdout } = three.run("test.mjs", ["--now"]);
  assert.match(
    stdout,
    /^Full run: does not wait for the tests in \S+two, which still waits\.$/m,
  );
  waiting.child.kill("SIGCONT");
  two.go();
  one.go();
  assert.equal(await waiting.ended, 0);
});

test("A run that cannot read the queue for a moment tries again", async () => {
  const f = worktrees("one", "two");
  const [one, two] = f.places;
  const first = one.start("test.mjs");
  await f.started(first);
  two.write("scripts/patient.mjs", patient.replace("50", "300"));
  const second = two.start("patient.mjs");
  await second.until("Full run: waits");
  const rename = (from: string, to: string) =>
    f.database().exec(`alter table ${from} rename to ${to}`);
  // Together more than ten times, but never one after the other.
  for (let i = 0; i < 4; i++) {
    rename("runs", "away");
    await sleep(1200);
    rename("away", "runs");
    await sleep(600);
  }
  assert.doesNotMatch(second.output(), /Started|cannot/);
  rename("runs", "away");
  // After ten times, it does not wait any more.
  await second.until("Full run: cannot use the queue, so it does not wait.");
  await second.until("Started");
  rename("away", "runs");
  one.go();
  assert.equal(await first.ended, 0);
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
