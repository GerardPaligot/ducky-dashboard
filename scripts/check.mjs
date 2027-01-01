// The short check: the format, the lengths, the types, the build, the private words, the
// quick tests, then the other tests near the change. `npm run check -- all` runs every
// test, and `npm run check -- types build` only these two. Prints one line for each check,
// and output only for failures.
import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { nearChanges } from "./choose.mjs";
import { known, record } from "./reuse.mjs";
import { mark, say, slowMark } from "./say.mjs";
import { endWithStarter } from "./starter.mjs";

endWithStarter();

// One name on each line, so that two branches can each add one.
// prettier-ignore
const names = [
  "format",
  "lengths",
  "types",
  "quick",
  "test",
  "build",
  "private",
];
const given = process.argv.slice(2);
// `npm test` gets the options, and refuses those that it does not know.
const options = given.filter((arg) => arg.startsWith("-"));
const named = given.filter((arg) => !arg.startsWith("-"));
const unknown = named.filter((name) => ![...names, "all"].includes(name));
if (unknown.length) {
  console.error(
    `Unknown: ${unknown.join(", ")}. Use all, ${names.join(", ")}.`,
  );
  process.exit(1);
}

let everything = named.includes("all");
let checks = named.length && !everything ? named : names;
// A full run has the quick tests too.
const whole = names.filter((name) => name !== "quick");
let tests = [];
if (!named.length) {
  const near = nearChanges();
  if (near.why) {
    everything = true;
    console.log(`Every test runs, because ${near.why}.`);
  } else {
    tests = near.tests;
    if (!tests.length) checks = names.filter((name) => name !== "test");
    console.log(
      [
        `${tests.length} of ${near.all.length} test files are near what changed since ${near.base.slice(0, 7)}. CI runs the others and the proofs.`,
        ...tests,
      ].join("\n  "),
    );
  }
}

let remember;
if (everything) {
  checks = whole;
  // `npm test` keeps the result of the tests. Without one, everything runs.
  const tests = !options.includes("--again") && known("tests");
  const others = tests && known("check");
  if (others) {
    say(
      `only \`private\` runs again, and dist/ was not built again. The tests passed with the same files ${tests}. The format, the lengths, the types and the build passed ${others}. \`--again\` runs everything.`,
    );
    // The private words are not in these files, so they can have changed.
    checks = ["private"];
  } else remember = record("check");
}

const failed = [];
// The tests reached the time limit of a full run, which says nothing of the files.
let late = false;
// From the end of the output of the tests, where Node repeats each failure.
const failure = /test at (.+):\d+:\d+\n✖ (.+) \([\d.]+ms\)/gm;
const failedTests = [];
const running = [];
let stopped = false;
// Without this, a check would go on alone.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    stopped = true;
    // npm passes this one on, but not SIGHUP.
    running.forEach((check) => check.kill("SIGTERM"));
  });
const run = (name) =>
  new Promise((resolve) => {
    const more = name === "test" ? [...options, ...tests] : [];
    const args = ["run", "--silent", name];
    if (more.length) args.push("--", ...more);
    // It ends when this process was killed.
    const env = { ...process.env, DUCKY_CHECK: process.pid };
    const check = execFile("npm", args, { env }, (error, stdout, stderr) => {
      if (name === "test" && error?.code === 124) {
        late = true;
        console.log("STOP test");
        return resolve();
      }
      console.log((error ? "FAIL " : "ok   ") + name);
      if (error) {
        failed.push(name);
        console.log((stdout + stderr).trim().slice(-6000));
        for (const [, file, test] of stdout.matchAll(failure))
          failedTests.push(`Failed test: ${file} · ${test}`);
      }
      resolve();
    });
    running.push(check);
    createInterface({ input: check.stdout }).on("line", (line) => {
      if (line.startsWith(mark) || line.startsWith(slowMark)) console.log(line);
    });
  });
const quick = checks.includes("quick") && run("quick");
await Promise.all([
  quick,
  ...checks
    .filter((name) => name !== "quick")
    .map(async (name) => {
      // Both use all the cores. The quick tests give their answer first.
      if (name === "test") await quick;
      if (!stopped) await run(name);
    }),
]);
const result = failed.length ? "failed" : late ? "stopped" : "passed";
remember?.(stopped ? "stopped" : result);
if (late) {
  process.exitCode = 124;
  console.log("Stopped: test");
}
if (failed.length) {
  process.exitCode = 1;
  // The output above can miss some. A release keeps these lines.
  console.log([...failedTests, "Failed: " + failed.join(", ")].join("\n"));
}
