// The short check: the format, the types, the build and the tests near the change.
// `npm run check -- all` runs every test, and `npm run check -- types build` only these
// two. Prints one line for each check, and output only for failures.
import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { nearChanges } from "./choose.mjs";
import { mark } from "./say.mjs";

const names = ["format", "types", "test", "build"];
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

let checks = named.length && !named.includes("all") ? named : names;
let tests = [];
if (!named.length) {
  const near = nearChanges();
  if (near.why) console.log(`Every test runs, because ${near.why}.`);
  else {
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

const failed = [];
const running = [];
// Without this, a check would go on alone.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () =>
    // npm passes this one on, but not SIGHUP.
    running.forEach((check) => check.kill("SIGTERM")),
  );
await Promise.all(
  checks.map(
    (name) =>
      new Promise((resolve) => {
        const more = name === "test" ? [...options, ...tests] : [];
        const args = ["run", "--silent", name];
        if (more.length) args.push("--", ...more);
        const check = execFile("npm", args, (error, stdout, stderr) => {
          console.log((error ? "FAIL " : "ok   ") + name);
          if (error) {
            failed.push(name);
            console.log((stdout + stderr).trim().slice(-6000));
          }
          resolve();
        });
        running.push(check);
        createInterface({ input: check.stdout }).on("line", (line) => {
          if (line.startsWith(mark)) console.log(line);
        });
      }),
  ),
);
if (failed.length) {
  process.exitCode = 1;
  console.log("Failed: " + failed.join(", "));
}
