// Runs every proof, or only the named ones: `npm run proof -- plans tasks`. Prints one
// line for each, and output only for failures.
import { execFile, execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { availableParallelism, constants } from "node:os";
// The temporary folders of the proofs and of Chrome go with this process.
import "../testing/folder.ts";
import { full } from "./full.mjs";
import { root } from "./git.mjs";
import { limit, stopTree, tooLong } from "./processes.mjs";
import { unlessPassed } from "./unless-passed.mjs";

const found = readdirSync(root + "/proofs")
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
const running = new Set();
// Without this, the proofs go on after the place in the queue is free.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    for (const { pid } of running) stopTree(pid);
    process.exit(128 + constants.signals[signal]);
  });
const prove = (name) =>
  new Promise((resolve) => {
    const start = Date.now();
    let timer;
    let late = false;
    const proof = execFile(
      process.execPath,
      ["--import", "tsx", `proofs/${name}.mjs`],
      { cwd: root },
      (error, stdout, stderr) => {
        clearTimeout(timer);
        running.delete(proof);
        const bad = error || late;
        const seconds = ((Date.now() - start) / 1000).toFixed(1);
        const passed = stdout.startsWith("Skipped") ? "skip" : "ok  ";
        console.log(`${bad ? "FAIL" : passed} ${name} ${seconds} s`);
        if (late) console.log(tooLong(name));
        if (bad) {
          process.exitCode = 1;
          console.log((stdout + stderr).trim().slice(-6000));
        }
        resolve();
      },
    );
    running.add(proof);
    if (limit)
      timer = setTimeout(() => {
        late = true;
        stopTree(proof.pid);
        // A process that the proof left can keep them open.
        proof.stdout.destroy();
        proof.stderr.destroy();
      }, limit * 1000);
  });

// Git ignores dist/, so a result would not say if the page was old.
function build() {
  const options = { cwd: root, encoding: "utf8", stdio: "pipe" };
  try {
    execFileSync("npm", ["run", "--silent", "build"], options);
    return true;
  } catch ({ stdout, stderr }) {
    console.log("FAIL build\n" + (stdout + stderr).trim().slice(-6000));
    return false;
  }
}

async function run() {
  if (!named.length && !process.env.CI && !build()) {
    process.exitCode = 1;
    return "failed";
  }
  await Promise.all(
    Array.from({ length: together }, async () => {
      while (waiting.length) await prove(waiting.shift());
    }),
  );
  console.log("Screenshots: " + root + "/proofs/output");
  return process.exitCode ? "failed" : "passed";
}

if (named.length) await run();
// With this variable, `live` reads more than these files.
else await (process.env.DUCKY_LIVE_READ ? full : unlessPassed)("proofs", run);
