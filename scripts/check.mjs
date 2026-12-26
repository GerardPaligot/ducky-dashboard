// Runs every check at once, or only the named ones: `npm run check -- types build`.
// Prints one line for each, and output only for failures.
import { execFile } from "node:child_process";

const all = ["format", "types", "test", "build"];
const given = process.argv.slice(2);
const unknown = given.filter((name) => !all.includes(name));
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(", ")}. Use ${all.join(", ")}.`);
  process.exit(1);
}
const checks = given.length ? given : all;
const failed = [];
await Promise.all(
  checks.map(
    (name) =>
      new Promise((resolve) => {
        execFile("npm", ["run", "--silent", name], (error, stdout, stderr) => {
          console.log((error ? "FAIL " : "ok   ") + name);
          if (error) {
            failed.push(name);
            console.log((stdout + stderr).trim().slice(-6000));
          }
          resolve();
        });
      }),
  ),
);
if (failed.length) {
  process.exitCode = 1;
  console.log("Failed: " + failed.join(", "));
}
