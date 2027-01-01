// The proofs of `proof.mjs`, which starts this under a guard: with `--build`, it builds the
// page first.
import { execFile, execFileSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { root } from "./git.mjs";
import { limit, stopTree, tooLong } from "./processes.mjs";
import { keepTimes } from "./proof-times.mjs";
import { slowMark } from "./say.mjs";
import { judge } from "./slow-files.mjs";

const given = process.argv.slice(2);
const waiting = given.filter((arg) => arg !== "--build");
// A proof waits a few seconds for what it expects, so a busy machine can fail it.
const together = Math.min(Math.ceil(availableParallelism() / 2), 6);
const times = {};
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
        const skipped = stdout.startsWith("Skipped");
        if (!skipped) times[name] = Number(seconds);
        const passed = skipped ? "skip" : "ok  ";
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
keepTimes(times);
// No list of exceptions and no second try: each proof stays below the limit.
const { slow, problems } = judge({
  times: Object.fromEntries(
    Object.entries(times).map(([name, seconds]) => [
      `proofs/${name}.mjs`,
      seconds,
    ]),
  ),
  limit: Number(process.env.DUCKY_SLOW_SECONDS) || 30,
  listed: {},
  exists: () => true,
  ci: limit > 0,
  rules: "See .agents/docs/quality.md#proofs.",
});
for (const line of slow) console.log(slowMark + line);
for (const line of problems) console.error(line);
if (problems.length) process.exitCode = 1;
