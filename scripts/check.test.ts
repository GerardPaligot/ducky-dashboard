import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const everything = [
  ...["build", "format", "lengths", "private", "test", "types"],
];
const tests = [
  "server/plans.test.ts",
  "server/plans-late.test.ts",
  "server/tasks.test.ts",
  "server/deep/plans-other.test.ts",
  "server/lists.test.ts",
];

function repository(given: Parameters<ReturnType<typeof world>["git"]>[0]) {
  const f = world();
  for (const name of tests) f.write(name);
  f.git(given);
  return f;
}

test("The short check runs the changed tests and those next to the changed code", () => {
  const f = repository({
    // A test that is gone cannot run.
    changed: ["server/lists.test.ts", "server/gone.test.ts", "README.md"],
    untracked: ["server/plans.ts"],
  });
  const { status, stdout } = f.run("check.mjs", []);
  assert.equal(status, 0);
  const chosen = [
    "server/lists.test.ts",
    "server/plans-late.test.ts",
    "server/plans.test.ts",
  ];
  assert.deepEqual(f.ran(), [
    "build",
    "format",
    "lengths",
    "private",
    "quick",
    "test -- " + chosen.join(" "),
    "types",
  ]);
  assert.match(stdout, /^3 of 5 test files .* since ba5e000\. CI runs the oth/);
  for (const name of chosen)
    assert.match(stdout, new RegExp(`^  ${name}$`, "m"));
});

test("The quick tests always run first, and only once", () => {
  const f = repository({
    changed: ["server/tasks.ts", "shared/rule.ts", "server/rule.quick.test.ts"],
  });
  for (const name of [
    ...["shared/rule.test.ts", "server/rule.quick.test.ts"],
    "server/tasks.quick.test.ts",
  ])
    f.write(name);
  // The other tests also start after a failure.
  f.command(
    "npm",
    `[ "$3" = quick ] && sleep 0.3
echo "$*" >> "${join(f.top, "order")}"
[ "$3" != quick ]
`,
  );
  const { status, stdout } = f.run("check.mjs", []);
  assert.equal(status, 1);
  assert.match(stdout, /^1 of 5 test files.*\n  server\/tasks\.test\.ts$/m);
  assert.match(stdout, /^Failed: quick$/m);
  const order = readFileSync(join(f.top, "order"), "utf8").split("\n");
  const at = (line: string) => order.indexOf("run --silent " + line);
  assert.ok(at("quick") >= 0);
  assert.ok(at("quick") < at("test -- server/tasks.test.ts"));
  assert.ok(at("types") < at("quick"), "it runs beside the other checks");
});

test("A part of a file runs the tests of that file", () => {
  // `plans-late` has a test of its own, and `-` in a folder does not count.
  const f = repository({
    changed: ["server/plans-new.ts", "server/tasks-old-part.ts"],
    untracked: ["server/plans-late.ts", "server/lists-new/other.ts"],
  });
  const { stdout } = f.run("check.mjs", []);
  assert.match(stdout, /^3 of 5 test files/);
  for (const name of ["plans", "plans-late", "tasks"])
    assert.match(stdout, new RegExp(`^  server/${name}\\.test\\.ts$`, "m"));
  // A changed test runs alone.
  f.git({ changed: ["server/plans-late.test.ts"] });
  assert.match(f.run("check.mjs", []).stdout, /^1 of 5 test files/);
});

test("The fixture of a part runs every test, because nothing says who uses it", () => {
  const f = repository({ changed: ["server/plans-old.fixture.ts"] });
  assert.match(
    f.run("check.mjs", []).stdout,
    /^Every test runs, because server\/plans-old\.fixture\.ts changed, and nothing says who uses it\.$/m,
  );
});

test("The lists of the long and the slow files need no test", () => {
  const f = repository({
    changed: ["scripts/long-files.json", "scripts/slow-files.json"],
  });
  assert.match(f.run("check.mjs", []).stdout, /^0 of 5 test files/);
});

test("A change without a test next to it runs none", () => {
  const f = repository({ changed: ["docs/guide.md", "browser/App.tsx"] });
  const { status, stdout } = f.run("check.mjs", []);
  assert.equal(status, 0);
  assert.deepEqual(f.ran(), [
    ...["build", "format", "lengths", "private", "quick", "types"],
  ]);
  assert.match(stdout, /^0 of 5 test files/);
});

test("The fixture of a test runs that test, and the others that import it", () => {
  const f = repository({ changed: ["server/plans.fixture.ts"] });
  f.write("server/lists.test.ts", 'import "./plans.fixture.ts";');
  const { stdout } = f.run("check.mjs", []);
  assert.match(stdout, /^3 of 5 test files/);
  assert.match(stdout, /^  server\/lists\.test\.ts$/m);
});

test("A fixture that imports a changed one counts as changed", () => {
  const f = repository({ changed: ["server/plans.fixture.ts"] });
  f.write("server/tasks.fixture.ts", 'import "./plans.fixture.ts";');
  f.write("server/lists.test.ts", 'import "./tasks.fixture.ts";');
  const { stdout } = f.run("check.mjs", []);
  assert.match(stdout, /^4 of 5 test files/);
  assert.doesNotMatch(stdout, /plans-other/);
  // This one has no test of its own.
  f.write("server/services.fixture.ts", 'import "./tasks.fixture.ts";');
  assert.match(
    f.run("check.mjs", []).stdout,
    /^Every test runs, because server\/services\.fixture\.ts imports a changed one, and nothing says who uses it\.$/m,
  );
});

test("A fixture runs its users, unless more than half of the tests use it", () => {
  const f = repository({ changed: ["shared/few.fixture.ts"] });
  const use = (test: string, fixture: string) =>
    f.write(test, `import "../shared/${fixture}";`);
  use("server/tasks.test.ts", "few.fixture.ts");
  use("server/lists.test.ts", "few.fixture.ts");
  const few = f.run("check.mjs", []).stdout;
  assert.match(few, /^2 of 5 test files/);
  for (const name of ["server/tasks", "server/lists"])
    assert.match(few, new RegExp(`^  ${name}\\.test\\.ts$`, "m"));
  // The third one uses it through another fixture.
  f.write("server/more.fixture.ts", "import '../shared/few.fixture.ts';");
  f.write("server/plans.test.ts", 'import "./more.fixture.ts";');
  assert.match(
    f.run("check.mjs", []).stdout,
    /^Every test runs, because shared\/few\.fixture\.ts changed, and 3 of 5 test files use it\.$/m,
  );
  f.git({ changed: ["server/more.fixture.ts"] });
  assert.match(f.run("check.mjs", []).stdout, /^1 of 5 test files/);
});

test("The tests beside a fixture do not count as its users", () => {
  const f = repository({ changed: ["server/plans.fixture.ts"] });
  for (const name of ["one", "two"]) f.write(`server/plans-${name}.test.ts`);
  // Four of seven are beside it, and none uses it.
  assert.match(f.run("check.mjs", []).stdout, /^4 of 7 test files/);
});

test("A changed script runs only the tests that use it", () => {
  const f = repository({ changed: ["scripts/measure.ts"] });
  f.write("scripts/measure.ts");
  assert.match(f.run("check.mjs", []).stdout, /^0 of 5 test files/);
  f.write("server/tasks.test.ts", 'run("measure.ts");');
  // A longer name is another file.
  f.write("server/plans.test.ts", 'run("not-measure.ts");');
  const one = f.run("check.mjs", []).stdout;
  assert.match(one, /^1 of 5 test files.*\n  server\/tasks\.test\.ts$/m);
  // Through a script, then through a fixture.
  f.write("scripts/report.mjs", 'import "./measure.ts";');
  f.write("server/lists.test.ts", 'run("report.mjs");');
  assert.match(f.run("check.mjs", []).stdout, /^2 of 5 test files/);
  f.write("server/measures.fixture.ts", 'run("scripts/measure.ts");');
  f.write("server/plans.test.ts", 'import "./measures.fixture.ts";');
  assert.match(f.run("check.mjs", []).stdout, /^3 of 5 test files/);
  // The one beside it does not have to name it.
  f.write("scripts/measure.test.ts");
  assert.match(f.run("check.mjs", []).stdout, /^4 of 6 test files/);
});

test("A test that names another test does not use what that one uses", () => {
  const f = repository({ changed: ["scripts/measure.ts"] });
  f.write("server/tasks.test.ts", 'run("measure.ts");');
  f.write("server/lists.test.ts", 'run("tasks.test.ts");');
  assert.match(f.run("check.mjs", []).stdout, /^1 of 5 test files/);
});

test("A file of scripts/ that is not code runs its users, or every test", () => {
  const f = repository({ changed: ["scripts/data.json"] });
  f.write("scripts/data.json");
  assert.match(
    f.run("check.mjs", []).stdout,
    /^Every test runs, because scripts\/data\.json changed, and nothing says who uses it\.$/m,
  );
  f.write("server/lists.test.ts", 'read("scripts/data.json");');
  assert.match(f.run("check.mjs", []).stdout, /^1 of 5 test files/);
});

for (const name of [
  "package.json",
  "package-lock.json",
  "scripts/check.mjs",
  "scripts/test.mjs",
  "scripts/guarded.mjs",
  "scripts/guard.mjs",
  "scripts/app.fixture.ts",
  "testing/setup.ts",
  "server/fixture.ts",
  "server/services.fixture.ts",
])
  test(`A change of ${name} runs every test, and says why`, () => {
    const f = repository({ changed: ["server/plans.ts", name] });
    const { status, stdout } = f.run("check.mjs", []);
    assert.equal(status, 0);
    assert.deepEqual(f.ran(), everything);
    assert.match(
      stdout,
      new RegExp(`^Every test runs, because ${name} changed`),
    );
  });

test("During a merge, what the default branch got does not count as changed", () => {
  // The Git of this test knows no difference with the old base.
  const f = repository({ changed: ["server/plans-late.test.ts"] });
  f.merging();
  const { status, stdout } = f.run("check.mjs", []);
  assert.equal(status, 0);
  assert.ok(f.ran().includes("test -- server/plans-late.test.ts"));
  assert.match(stdout, /^1 of 5 test files are near .* since ba5e000\./);
});

test("Without an answer from Git, every test runs", () => {
  const f = repository({ changed: ["server/plans.ts"] });
  f.noGit();
  const { stdout } = f.run("check.mjs", []);
  assert.deepEqual(f.ran(), everything);
  assert.match(stdout, /^Every test runs, because Git cannot compare/);
});

test("In the folder of a release, every test runs", () => {
  // This Git answers for a repository around the folder.
  const f = repository({ changed: ["server/plans.ts"] });
  rmSync(join(f.app, ".git"));
  const { stdout } = f.run("check.mjs", []);
  assert.deepEqual(f.ran(), everything);
  assert.match(stdout, /^Every test runs, because this folder is not/);
});

test("`all` runs everything, whatever changed", () => {
  const f = repository({ changed: ["README.md"] });
  const { status, stdout } = f.run("check.mjs", ["all"]);
  assert.equal(status, 0);
  assert.deepEqual(f.ran(), everything);
  assert.doesNotMatch(stdout, /fail/i);
});

test("Each failed check is named, and the others still run", () => {
  const f = world();
  f.npm(["types", "format"]);
  const { status, stdout } = f.run("check.mjs", ["types", "build", "format"]);
  assert.equal(status, 1);
  assert.deepEqual(f.ran(), ["build", "format", "types"]);
  assert.match(stdout, /^ok   build$/m);
  for (const name of ["types", "format"]) {
    assert.match(stdout, new RegExp(`^FAIL ${name}$`, "m"));
    assert.match(stdout, new RegExp(`^Problem in ${name}$`, "m"));
    assert.match(stdout, new RegExp(`^Failed: .*\\b${name}\\b`, "m"));
  }
  assert.doesNotMatch(stdout, /^Failed: .*build/m);
});

test("The end names each test that failed, also when its output is cut", () => {
  const f = world();
  f.command(
    "npm",
    `cat <<'END'
✖ late (1.5ms)
✖ failing tests:

test at server/plans.test.ts:12:3
✖ waits (at most) (2.25ms)
  Error: private
  test at server/other.test.ts:1:1
  ✖ not a test (1ms)
${"x".repeat(7000)}

test at server/tasks.test.ts:1:1
✖ server/tasks.test.ts (120.7ms)
  'test failed'
END
exit 1
`,
  );
  const { stdout } = f.run("check.mjs", ["test"]);
  assert.match(
    stdout,
    /\nFailed test: server\/plans\.test\.ts · waits \(at most\)\nFailed test: server\/tasks\.test\.ts · server\/tasks\.test\.ts\nFailed: test\n$/,
  );
  assert.equal(stdout.match(/^Failed test: /gm)?.length, 2);
});

test("An unknown name is refused before any check runs", () => {
  const f = world();
  const { status, stderr } = f.run("check.mjs", ["types", "typos"]);
  assert.equal(status, 1);
  assert.match(stderr, /typos/);
  assert.deepEqual(f.ran(), []);
});

test("A stopped check stops what it started", async () => {
  const f = world();
  const log = join(f.top, "stopped");
  // It ends by itself later, so that a failed test leaves nothing.
  f.command(
    "npm",
    `trap 'echo "$3" >> "${log}"; exit 1' TERM
echo "Full run: starts"
for i in $(seq 200); do sleep 0.05; done`,
  );
  // npm passes on SIGTERM, but not this one.
  const check = f.start("check.mjs", ["types"]);
  await check.until("Full run: starts");
  check.child.kill("SIGHUP");
  assert.equal(await check.ended, 1);
  assert.equal(readFileSync(log, "utf8"), "types\n");
});

test("What a full run says of itself shows before the end", async () => {
  const f = world();
  const go = join(f.top, "go");
  f.command(
    "npm",
    `echo "Details"; echo "Full run: waits"; echo "Slow file: a.test.ts"; until [ -e "${go}" ]; do sleep 0.05; done`,
  );
  const check = f.start("check.mjs", ["test"]);
  await check.until("Full run: waits");
  writeFileSync(go, "");
  assert.equal(await check.ended, 0);
  assert.equal(
    check.output(),
    "Full run: waits\nSlow file: a.test.ts\nok   test\n",
  );
});

test("Tests that reached their time limit are stopped, and did not fail", () => {
  const f = world();
  const npm = (others: number) =>
    f.command("npm", `[ "$3" = test ] && exit 124\nexit ${others}\n`);
  npm(0);
  const { status, stdout } = f.run("check.mjs", ["test", "types"]);
  assert.equal(status, 124);
  assert.match(stdout, /^STOP test$/m);
  assert.match(stdout, /^Stopped: test$/m);
  assert.doesNotMatch(stdout, /fail/i);
  // Another check that failed counts more.
  npm(1);
  const failed = f.run("check.mjs", ["test", "types"]);
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /^Failed: types$/m);
  // Only the tests have this limit.
  f.command("npm", "exit 124\n");
  assert.equal(f.run("check.mjs", ["types"]).status, 1);
});
