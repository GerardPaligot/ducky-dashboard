// Starts the command of a run, and stops everything that the run left: when the command
// ends, when the runner is gone, or after the time limit. It is a process of its own,
// because a test file in an endless loop cannot look, and a killed runner cannot either.
// It stops only what it saw descend from its command, or what has the mark of this run.
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

let root;
let ended;
let id;
let stopping = false;
// The start of each process of this run, by its number. Another process can get the same
// number later, but not with the same start.
const known = new Map();

const ps = (...args) =>
  new Promise((resolve, reject) =>
    execFile(
      "ps",
      args,
      {
        encoding: "utf8",
        maxBuffer: Infinity,
        env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    ),
  );

async function list() {
  const text = await ps("-A", "-o", "pid=,ppid=,pgid=,stat=,lstart=");
  return text
    .split("\n")
    .map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/))
    .filter((found) => found && !found[4].startsWith("Z"))
    .map(([, pid, parent, group, , date]) => ({
      pid: Number(pid),
      parent: Number(parent),
      group: Number(group),
      born: Date.parse(date + " UTC"),
    }))
    .filter(({ pid, born }) => pid !== process.pid && !Number.isNaN(born));
}

// The numbers of the processes with the mark. Never print what this reads: it has the
// environment of every process of the user.
async function marked(all) {
  const mark = "DUCKY_GUARD=" + id;
  if (process.platform === "linux")
    return all
      .map(({ pid }) => pid)
      .filter((pid) => {
        try {
          const text = readFileSync(`/proc/${pid}/environ`, "utf8");
          return text.split("\0").includes(mark);
        } catch {
          // It ended, or belongs to another user.
          return false;
        }
      });
  const text = await ps("axeww", "-o", "pid=,command=");
  return text
    .split("\n")
    .filter((line) => line.split(" ").includes(mark))
    .map((line) => parseInt(line, 10));
}

// The date can move by a second on Linux.
const isMine = (one) => Math.abs(known.get(one?.pid) - one?.born) < 2000;

// Gives the processes of this run.
async function look({ marks = false } = {}) {
  const all = await list();
  const byPid = new Map(all.map((one) => [one.pid, one]));
  const add = ({ pid, born }) => known.set(pid, born);
  if (marks) {
    const found = new Set(await marked(all));
    all.filter(({ pid }) => found.has(pid)).forEach(add);
  }
  const first = byPid.get(root.pid);
  if (first?.parent === process.pid) add(first);
  // Without its first process, the group still has that number.
  const ownGroup = !first || isMine(first);
  let found;
  do {
    found = all.filter(
      (one) =>
        !isMine(one) &&
        (isMine(byPid.get(one.parent)) || (ownGroup && one.group === root.pid)),
    );
    found.forEach(add);
  } while (found.length);
  return all.filter(isMine);
}

function kill(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch {
    // It ended meanwhile.
  }
}

function finish(message) {
  if (!process.connected) process.exit();
  // The runner closes the channel when it has the place in the queue again. So the place
  // is never free before the runner kept its result.
  process.on("disconnect", () => process.exit());
  process.send(message, () => {});
}

async function stop(late = false) {
  if (!root) process.exit();
  if (stopping) return;
  stopping = true;
  const start = performance.now();
  let mine = [];
  for (let turn = 0; ; turn++) {
    const time = performance.now() - start;
    try {
      mine = await look({ marks: true });
    } catch {
      // Only the root is certain, and its number is its own until it ended.
      if (!ended) kill(-root.pid, "SIGKILL");
      mine = [];
    }
    if ((!mine.length && ended) || time > 8000) break;
    if (!turn) root.kill("SIGTERM");
    else if (ended || time > 2000)
      for (const { pid } of mine) kill(pid, "SIGKILL");
    await sleep(100);
  }
  finish({ ...ended, late, left: mine.length });
}

async function work(start) {
  ({ id } = start);
  root = spawn(start.command, start.args, {
    stdio: "inherit",
    detached: true,
    env: { ...process.env, DUCKY_GUARD: id },
  });
  root.on("exit", (code, signal) => {
    ended = { code, signal };
    stop();
  });
  let worked = 0;
  let last = performance.now();
  while (!stopping) {
    // Without an answer, the next turn asks again.
    await look().catch(() => {});
    await sleep(1000);
    const now = performance.now();
    // A Mac that sleeps does not use the limit.
    worked += Math.min(now - last, 5000);
    last = now;
    if (start.seconds && worked >= start.seconds * 1000) stop(true);
  }
}

process.on("message", ({ start }) => (start ? work(start) : stop()));
process.on("disconnect", () => stop());
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => stop());
