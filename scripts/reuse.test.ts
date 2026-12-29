import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  globSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

type World = ReturnType<typeof repository>;

// Two worktrees with the same files. The test and the proof count their runs. They wait
// while `hold` exists, and fail while `fail` does.
function repository() {
  const f = world();
  const at = (name: string) => join(f.top, name);
  const text = `
    import { appendFileSync, existsSync } from "node:fs";
    appendFileSync(${JSON.stringify(at("runs"))}, "+");
    while (existsSync(${JSON.stringify(at("hold"))}))
      await new Promise((done) => setTimeout(done, 20));
    if (existsSync(${JSON.stringify(at("fail"))})) throw Error("Failed");`;
  const other = f.worktree("other");
  for (const place of [f, other]) {
    place.write("server/a.test.ts", text);
    place.write("server/a.ts", "one");
    place.write("proofs/a.mjs", text);
  }
  const runs = () =>
    existsSync(at("runs")) ? readFileSync(at("runs"), "utf8").length : 0;
  return {
    ...f,
    other,
    runs,
    has: (name: string) => writeFileSync(at(name), ""),
    hasNot: (name: string) => rmSync(at(name)),
    started: async (run: ReturnType<typeof f.start>) => {
      while (!runs()) {
        assert.equal(run.child.exitCode ?? run.child.signalCode, null);
        await new Promise((done) => setTimeout(done, 20));
      }
    },
  };
}

const nothingRan = /^Full run: nothing ran again\. The (tests|proofs) passed/m;

test("The same files in another worktree are not tested again", () => {
  const f = repository();
  assert.equal(f.run("test.mjs", []).status, 0);
  const { status, stdout } = f.other.run("test.mjs", []);
  assert.equal(status, 0);
  assert.equal(f.runs(), 1);
  const year = new Date().getFullYear();
  assert.match(
    stdout,
    new RegExp(
      `${nothingRan.source} .* ${year}, \\d\\d:\\d\\d in ${f.app}\\.`,
      "m",
    ),
  );
  // The proofs have their own result, with a page that is built first.
  assert.equal(f.run("proof.mjs", []).status, 0);
  assert.equal(f.runs(), 2);
  assert.deepEqual(f.ran(), ["build"]);
  assert.match(f.other.run("proof.mjs", []).stdout, nothingRan);
  assert.equal(f.runs(), 2);
  // The proof `live` reads more than the files.
  assert.equal(f.run("proof.mjs", [], { DUCKY_LIVE_READ: "1" }).status, 0);
  assert.equal(f.runs(), 3);
  // Named files, and `--again`, always run.
  f.run("test.mjs", ["server/a.test.ts"]);
  f.run("test.mjs", ["--again"]);
  assert.equal(f.runs(), 5);
});

// What makes a passed run useless for the next one, and the environment of that one.
const differences: Record<string, (f: World) => NodeJS.ProcessEnv | void> = {
  "a changed file": (f) => f.write("server/a.ts", "two"),
  "a new file": (f) => f.write("server/b.ts"),
  "a file with another name": (f) =>
    renameSync(join(f.app, "server/b.ts"), join(f.app, "server/c.ts")),
  "a file that can now run": (f) =>
    chmodSync(join(f.app, "server/a.ts"), 0o755),
  "other packages": (f) => f.write("node_modules/.package-lock.json", "[]"),
  "another version of Node": (f) => {
    const file = join(f.top, "node.mjs");
    writeFileSync(
      file,
      'Object.defineProperty(process, "version", { value: process.version + "1" });',
    );
    return { NODE_OPTIONS: "--import=" + file };
  },
  "results of 7 days ago": (f) => {
    for (const file of results(f)) {
      const { at, ...result } = JSON.parse(readFileSync(file, "utf8"));
      const old = { ...result, at: at - 7 * 86_400_000 };
      writeFileSync(file, JSON.stringify(old));
    }
  },
  "results that are not readable": (f) => {
    for (const file of results(f)) writeFileSync(file, "{");
  },
  CI: () => ({ CI: "true" }),
  "the folder of a release": (f) => rmSync(join(f.app, ".git")),
};
const results = (f: World) =>
  globSync(join(f.top, "home/.cache/ducky-checks/*/passed/*"));

test("The tests run again when anything differs", () => {
  const f = repository();
  assert.equal(f.run("test.mjs", []).status, 0);
  for (const [name, change] of Object.entries(differences)) {
    assert.match(f.run("test.mjs", []).stdout, nothingRan, "before " + name);
    const before = f.runs();
    const { status } = f.run("test.mjs", [], change(f) ?? {});
    assert.equal(status, 0, name);
    assert.equal(f.runs(), before + 1, name);
  }
});

test("Without a new page, no proof runs", () => {
  const f = repository();
  f.npm(["build"]);
  const { status, stdout } = f.run("proof.mjs", []);
  assert.equal(status, 1);
  assert.match(stdout, /^FAIL build\nProblem in build$/m);
  assert.equal(f.runs(), 0);
});

test("A failed run is not remembered, and forgets that the same files passed", () => {
  const f = repository();
  assert.equal(f.run("test.mjs", []).status, 0);
  f.has("fail");
  assert.equal(f.run("test.mjs", ["--again"]).status, 1);
  assert.equal(f.run("test.mjs", []).status, 1);
  assert.equal(f.runs(), 3);
});

test("A run of some tests is not remembered", () => {
  const f = repository();
  assert.equal(f.run("test.mjs", ["--test-name-pattern=a"]).status, 0);
  f.run("test.mjs", ["server/a.test.ts"]);
  f.run("test.mjs", []);
  assert.equal(f.runs(), 3);
});

const during: Record<string, (f: World) => void> = {
  "a changed file": (f) => f.write("server/a.ts", "two"),
  "a file that changed and changed back": (f) => {
    f.write("server/a.ts", "two");
    f.write("server/a.ts", "one");
  },
};
for (const [name, change] of Object.entries(during))
  test(`A run with ${name} is not remembered`, async () => {
    const f = repository();
    f.has("hold");
    const run = f.start("test.mjs");
    await f.started(run);
    change(f);
    f.hasNot("hold");
    assert.equal(await run.ended, 0);
    f.write("server/a.ts", "one");
    f.run("test.mjs", []);
    f.write("server/a.ts", "two");
    f.run("test.mjs", []);
    assert.equal(f.runs(), 3);
  });

test("A stopped run changes nothing", async () => {
  const f = repository();
  assert.equal(f.run("test.mjs", []).status, 0);
  rmSync(join(f.top, "runs"));
  f.has("hold");
  const run = f.start("test.mjs", ["--again"]);
  await f.started(run);
  run.child.kill("SIGTERM");
  assert.notEqual(await run.ended, 0);
  assert.match(f.run("test.mjs", []).stdout, nothingRan);

  f.write("server/a.ts", "two");
  rmSync(join(f.top, "runs"));
  const second = f.start("test.mjs");
  await f.started(second);
  second.child.kill("SIGTERM");
  await second.ended;
  f.hasNot("hold");
  f.run("test.mjs", []);
  assert.equal(f.runs(), 2);
});

test("A run that waited for the same files does not run them again", async () => {
  const f = repository();
  f.has("hold");
  const first = f.start("test.mjs");
  await f.started(first);
  const second = f.other.start("test.mjs");
  await second.until("Full run: waits");
  f.hasNot("hold");
  assert.equal(await first.ended, 0);
  assert.equal(await second.ended, 0);
  assert.match(second.output(), nothingRan);
  assert.equal(f.runs(), 1);
});

const others = ["build", "format", "lengths", "private", "types"];

// An npm where only `npm test` is the real script. It fails the check that has a file with
// its name.
const realTests = (f: World) =>
  f.command(
    "npm",
    `[ "$3" = test ] || { echo "$*" >> "${f.top}/log"; [ ! -e "${f.top}/$3" ]; exit; }
shift 3
[ "$1" = -- ] && shift
exec "${process.execPath}" scripts/test.mjs "$@"
`,
  );

for (const name of others)
  test(`A full check where the ${name} failed is not reused`, () => {
    const f = repository();
    realTests(f);
    f.has(name);
    assert.equal(f.run("check.mjs", ["all"]).status, 1);
    f.hasNot(name);
    rmSync(join(f.top, "log"));
    // Its tests passed, so only the others run again.
    assert.equal(f.run("check.mjs", ["all"]).status, 0);
    assert.deepEqual(f.ran(), others);
    assert.equal(f.runs(), 1);
  });

test("A full check is reused only with the result of its tests", () => {
  const f = repository();
  realTests(f);
  const check = (place: Pick<World, "run">, ...args: string[]) => {
    rmSync(join(f.top, "log"), { force: true });
    const { status, stdout } = place.run("check.mjs", args);
    assert.equal(status, 0);
    return stdout;
  };
  // The tests alone say nothing of the other checks.
  assert.equal(f.run("test.mjs", []).status, 0);
  assert.match(check(f, "all"), nothingRan);
  assert.deepEqual(f.ran(), others);
  assert.equal(f.runs(), 1);

  const text = check(f.other, "all");
  assert.match(
    text,
    /^Full run: only `private` runs again, and dist\/ was not/,
  );
  assert.ok(text.includes(f.app));
  // The private words are outside these files, so they can have changed.
  assert.deepEqual(f.ran(), ["private"]);
  f.has("private");
  assert.equal(f.other.run("check.mjs", ["all"]).status, 1);
  f.hasNot("private");
  // That failure says nothing of the others.
  check(f.other, "all");
  assert.deepEqual(f.ran(), ["private"]);

  check(f, "all", "--again");
  assert.deepEqual(f.ran(), others);
  assert.equal(f.runs(), 2);

  f.has("fail");
  assert.equal(f.run("test.mjs", ["--again"]).status, 1);
  f.hasNot("fail");
  check(f, "all");
  assert.deepEqual(f.ran(), others);
  assert.equal(f.runs(), 4);
});
