// The proofs of `proof.mjs`, which starts this under a guard: with `--build`, it builds the
// page first.
import { execFile, execFileSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { root } from "./git.mjs";
import { limit, stopTree, tooLong } from "./processes.mjs";

const given = process.argv.slice(2);
const waiting = given.filter((arg) => arg !== "--build");
// A proof waits a few seconds for what it expects, so a busy machine can fail it.
const together = Math.min(Math.ceil(availableParallelism() / 2), 6);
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

if (given.includes("--build") && !build()) process.exit(1);
await Promise.all(
  Array.from({ length: together }, async () => {
    while (waiting.length) await prove(waiting.shift());
  }),
);
console.log("Screenshots: " + root + "/proofs/output");
