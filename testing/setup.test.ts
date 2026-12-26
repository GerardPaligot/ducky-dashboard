import "./setup.ts";
import { folder } from "./folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withGit } from "./git.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const setup = JSON.stringify(import.meta.resolve("./setup.ts"));
const folders = JSON.stringify(import.meta.resolve("./folder.ts"));

// Runs a test file alone, in its own place for temporary folders.
function run(text: string, tmp = folder("tmp")) {
  const file = join(folder("sample"), "sample.test.mjs");
  writeFileSync(
    file,
    `import ${setup};
     import { folder } from ${folders};
     import { test } from "node:test";
     import { execFileSync, spawnSync } from "node:child_process";
     import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
     import { tmpdir } from "node:os";
     import { join } from "node:path";
     ${text}`,
  );
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const { status, signal, stdout, stderr } = spawnSync(
    process.execPath,
    ["--test", file],
    { cwd: root, encoding: "utf8", env: { ...env, TMPDIR: tmp } },
  );
  return { status, signal, tmp, output: stdout + stderr };
}

const passes = `test("passes", () => {});`;

for (const [name, code] of Object.entries({
  "by its name": `execFileSync("git", ["status", "-s"]);`,
  "and hides the error": `try { execFileSync("git", ["status", "-s"]) } catch {}`,
  "in another process": `spawnSync("sh", ["-c", "git status -s || true"]);`,
  "by its path": `spawnSync(${JSON.stringify(
    execFileSync("sh", ["-c", "PATH=/usr/bin:/usr/local/bin command -v git"], {
      encoding: "utf8",
    }).trim(),
  )}, ["status", "-s"]);`,
}))
  test(`A test file that starts Git ${name} fails, and says what to read`, () => {
    const { status, output } = run(`test("starts", () => { ${code} });`);
    assert.equal(status, 1);
    assert.match(output, /sample\.test\.mjs started Git/);
    assert.match(output, /git status -s/);
    assert.match(output, /"Git in the tests" in \.agents\/docs\/quality\.md/);
  });

test("A test file that starts no Git passes", () => {
  const { status, output } = run(passes);
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /started Git/);
});

const makes = `
  const path = folder("closed");
  mkdirSync(join(path, "worktree/inside"), { recursive: true });
  writeFileSync(join(path, "worktree/inside/file"), "1");
  mkdtempSync(join(tmpdir(), "of-ducky-"));
  chmodSync(join(path, "worktree/inside"), 0o000);
  chmodSync(join(path, "worktree"), 0o000);`;

test("Nothing stays after a test file, also when it fails or closed a folder", () => {
  const tmp = folder("tmp");
  mkdirSync(join(tmp, "of-somebody"));
  const before = readdirSync(tmp);
  const good = run(`test("passes", () => { ${makes} });`, tmp);
  assert.equal(good.status, 0, good.output);
  assert.deepEqual(readdirSync(tmp), before);
  const bad = run(`test("fails", () => { ${makes} throw Error("no"); });`, tmp);
  assert.equal(bad.status, 1);
  assert.deepEqual(readdirSync(tmp), before);
  // It also goes when the file stops in the middle.
  const stop = `process.kill(process.pid, "SIGTERM");
    await new Promise((done) => setTimeout(done, 5000));`;
  run(`test("stops", async () => { ${makes} ${stop} });`, tmp);
  assert.deepEqual(readdirSync(tmp), before);
});

test("The next run removes what a killed one left, after a day, and nothing else", () => {
  const tmp = folder("tmp");
  const kill = `process.kill(process.pid, "SIGKILL");`;
  run(`test("dies", () => { ${makes} ${kill} });`, tmp);
  const [left, ...others] = readdirSync(tmp);
  assert.match(left, /^ducky-tests-\d+-\w{6}$/);
  assert.deepEqual(others, []);
  run(passes, tmp);
  assert.deepEqual(readdirSync(tmp), [left], "it is not a day old");

  const old = new Date(Date.now() - 25 * 3_600_000);
  const age = (name: string) => utimesSync(join(tmp, name), old, old);
  // This process runs, so it can still use its folder.
  const used = `ducky-tests-${process.pid}-aaaaaa`;
  const dead = left.match(/\d+/)![0];
  const file = `ducky-tests-${dead}-bbbbbb`;
  const stay = [used, file, "ducky-trials-aaaaaa", `ducky-tests-${dead}`];
  for (const name of stay)
    if (name === file) writeFileSync(join(tmp, name), "");
    else mkdirSync(join(tmp, name));
  for (const name of [left, ...stay]) age(name);
  run(passes, tmp);
  assert.ok(!existsSync(join(tmp, left)));
  assert.deepEqual(readdirSync(tmp).sort(), stay.sort());
});

const read = (path: string) => readFileSync(join(root, path), "utf8");
const sources = globSync(
  "{browser,deploy,proofs,scripts,server,shared,testing}/**/*.{ts,tsx,mjs}",
  { cwd: root },
);
const tests = sources.filter((path) => /\.test\.tsx?$/.test(path));

// A command that a file starts, as a word or at the start of one for a shell.
const startsGit = (text: string) => /\(\s*["'`]git["'` ]/.test(text);

test("Only `server/git.ts` starts Git in the server", () => {
  for (const text of [
    'execute("git", args)',
    "spawn(\n  'git', [])",
    "exec(`git log`)",
  ])
    assert.ok(startsGit(text), text);
  const others = sources.filter(
    (path) =>
      path.startsWith("server/") &&
      path !== "server/git.ts" &&
      !/\.(test|fixture)\.ts$/.test(path) &&
      startsGit(read(path)),
  );
  assert.deepEqual(others, [], "Ask Git through server/git.ts.");
});

test("Every test file imports the setup first, and the list has only test files", () => {
  assert.ok(tests.length > 50);
  const others = tests.filter(
    (path) => !/^import "(\.\.?\/)+(testing\/)?setup\.ts";\n/.test(read(path)),
  );
  assert.deepEqual(others, [], "Import testing/setup.ts first.");
  for (const [path, reason] of Object.entries(withGit)) {
    assert.ok(tests.includes(path), path);
    assert.ok(reason);
  }
});

test("Tests, fixtures and proofs make their temporary folders in one place", () => {
  // Ducky and its release make some of their own.
  const own = /^(server|deploy|browser|shared)\/(?!.*(\.test|fixture)\.tsx?$)/;
  const makes = /mkdtemp|mkdir\w*\([^;]*tmpdir\(/;
  const allowed = ["testing/folder.ts", "testing/setup.test.ts"];
  const others = sources.filter(
    (path) =>
      !own.test(path) && !allowed.includes(path) && makes.test(read(path)),
  );
  assert.deepEqual(others, [], "Use `folder` of testing/folder.ts.");
});
