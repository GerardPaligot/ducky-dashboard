// Runs every proof, or only the named ones: `npm run proof -- plans tasks`. Prints one
// line for each, and output only for failures.
import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
// The temporary folders of the proofs and of Chrome go with this process.
import "../testing/folder.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const found = readdirSync(root + "proofs")
  .filter((file) => file.endsWith(".mjs"))
  .map((file) => file.slice(0, -".mjs".length));
const named = process.argv.slice(2);
const unknown = named.filter((name) => !found.includes(name));
if (unknown.length || !found.length) {
  console.error(
    unknown.length
      ? `No proof is named ${unknown.join(", ")}. Choose from: ${found.join(", ")}.`
      : "No proof was found in proofs/.",
  );
  process.exit(1);
}

const waiting = named.length ? named : found;
// A proof waits a few seconds for what it expects, so a busy machine can fail it.
const together = Math.min(Math.ceil(availableParallelism() / 2), 6);
const run = (name) =>
  new Promise((resolve) => {
    const start = Date.now();
    execFile(
      process.execPath,
      ["--import", "tsx", `proofs/${name}.mjs`],
      { cwd: root },
      (error, stdout, stderr) => {
        const seconds = ((Date.now() - start) / 1000).toFixed(1);
        const passed = stdout.startsWith("Skipped") ? "skip" : "ok  ";
        console.log(`${error ? "FAIL" : passed} ${name} ${seconds} s`);
        if (error) {
          process.exitCode = 1;
          console.log((stdout + stderr).trim().slice(-6000));
        }
        resolve();
      },
    );
  });
await Promise.all(
  Array.from({ length: together }, async () => {
    while (waiting.length) await run(waiting.shift());
  }),
);
console.log("Screenshots: " + root + "proofs/output");
