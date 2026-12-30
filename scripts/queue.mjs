// One full run of the tests or of the proofs at a time on this computer, for every clone
// and its worktrees, in the order of arrival.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { root, shared } from "./git.mjs";
import { duration, longest } from "./guarded.mjs";
import { say } from "./say.mjs";

const day = 86_400_000;
const time = (ms) => new Date(ms).toLocaleTimeString("en-GB");

// When these processes started. Undefined if `ps` cannot say, as in some sandboxes.
function starts(pids) {
  const { status, stdout } = spawnSync(
    "ps",
    ["-o", "pid=,lstart=", "-p", pids.join()],
    { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } },
  );
  // 1 means that some are gone.
  if (status !== 0 && status !== 1) return;
  const found = new Map();
  for (const line of stdout.split("\n")) {
    const [, pid, date] = line.match(/^\s*(\d+)\s+(.+?)\s*$/) ?? [];
    if (pid) found.set(Number(pid), Date.parse(date + " UTC"));
  }
  // This process always runs.
  return found.has(process.pid) ? found : undefined;
}

// A run that was killed, or that ran before a restart of the Mac, left its row. Another
// process can have its pid now, but not its start.
function dead(rows) {
  if (!rows.length) return [];
  const born = starts([process.pid, ...rows.map(({ pid }) => pid)]);
  return rows.filter((row) => {
    if (!born) return false;
    // The date can move by a second on Linux.
    const same = Math.abs(born.get(row.pid) - row.born) < 2000;
    return !born.has(row.pid) || (row.born !== null && !same);
  });
}

// Each run has a row in both files, always with the same content and in the same order.
// `main` is the queue of the computer. `repository` is the one of this clone, which the
// scripts of before still read and write.
const files = ["main", "repository"];

function open() {
  const folder = shared();
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(dirname(folder), "queue.sqlite"), {
    timeout: 5000,
  });
  db.prepare("attach ? as repository").run(join(folder, "queue-1.sqlite"));
  // `id` is the order of arrival, and is never used again.
  for (const file of files)
    db.exec(`create table if not exists ${file}.runs (
    id integer primary key autoincrement,
    kind text not null,
    place text not null,
    pid integer not null,
    born integer,
    arrived integer not null,
    started integer,
    ended integer,
    result text
  ) strict`);
  return db;
}

// Locks both files, so that every run sees the same order in each.
function together(db, change) {
  db.exec("begin immediate");
  try {
    const result = change();
    db.exec("commit");
    return result;
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

function arrive(db, kind) {
  const born = starts([process.pid])?.get(process.pid) ?? null;
  const now = Date.now();
  return together(db, () =>
    files.map((file) => {
      db.prepare(`delete from ${file}.runs where ended < ?`).run(
        now - 30 * day,
      );
      return db
        .prepare(
          `insert into ${file}.runs (kind, place, pid, born, arrived) values (?, ?, ?, ?, ?)`,
        )
        .run(kind, root, process.pid, born, now).lastInsertRowid;
    }),
  );
}

// Changes the rows of this run.
const update = (db, ids, what, ...values) =>
  together(db, () =>
    files.forEach((file, at) =>
      db
        .prepare(
          `update ${file}.runs set ${what} where id = ? and ended is null`,
        )
        .run(...values, ids[at]),
    ),
  );

// Gives the runs that this one waits for, the first one first. Without one, or with
// `now`, this run started.
function step(db, ids, now) {
  const others = (more = "") =>
    files.flatMap((file, at) =>
      db
        .prepare(
          `select *, '${file}' as file from ${file}.runs
           where ended is null and id <> :id ${more}`,
        )
        .all({ id: ids[at] }),
    );
  const gone = dead(others());
  return together(db, () => {
    for (const { file, id } of gone)
      db.prepare(
        `update ${file}.runs set ended = ?, result = 'killed' where id = ? and ended is null`,
      ).run(Date.now(), id);
    // A new run is in both files, and keeps its row of the first one here. One of an old
    // script is only in the second.
    const before = new Map(
      others("and (started is not null or id < :id)")
        .reverse()
        .map((row) => [row.pid, row]),
    );
    if (!before.size || now)
      files.forEach((file, at) =>
        db
          .prepare(`update ${file}.runs set started = ? where id = ?`)
          .run(Date.now(), ids[at]),
      );
    return [...before.values()].sort(
      (a, b) =>
        Number(a.started === null) - Number(b.started === null) ||
        a.arrived - b.arrived,
    );
  });
}

const nameOf = ({ kind, place }) => `the ${kind} in ${place}`;

function waiting([first, ...others]) {
  const since = first.started
    ? `started at ${time(first.started)}`
    : `waits since ${time(first.arrived)}`;
  const count = others.length
    ? `${others.length + 1} full runs are`
    : "1 full run is";
  return `waits for ${nameOf(first)}, which ${since}. ${count} before this one.`;
}

const notWaiting = (first) =>
  `does not wait for ${nameOf(first)}` +
  (first.started
    ? ". Both work at the same time, so failures can come from this."
    : ", which still waits.");

// Returns when the run can start, looking each `every` milliseconds. `hold` gives the
// place to another process, and `leave` frees it.
export async function takeTurn(kind, { now = false, every = 1000 } = {}) {
  let db;
  let ids;
  const change = (...args) => {
    try {
      if (ids) update(db, ids, ...args);
    } catch {
      // The place stays with its process, and the next run sees when that one is gone.
    }
  };
  const turn = {
    hold(pid) {
      const born = starts([process.pid, pid])?.get(pid) ?? null;
      change("pid = ?, born = ?", pid, born);
    },
    leave: (result) => change("ended = ?, result = ?", Date.now(), result),
  };
  process.on("exit", () => turn.leave("stopped"));
  try {
    db = open();
    if (!db) return turn;
    ids = arrive(db, kind);
    let told;
    let warned;
    for (let failures = 0; ; await sleep(every)) {
      let before;
      try {
        before = step(db, ids, now);
        failures = 0;
      } catch (error) {
        // Another run can lock the files for a moment.
        if (++failures === 10) throw error;
        continue;
      }
      const [first] = before;
      if (!first) return turn;
      if (now) {
        say(notWaiting(first));
        return turn;
      }
      // Its process changes: first the runner, then the guard.
      const state = [first.file, first.id, before.length].join();
      if (told !== state) say(waiting(before));
      told = state;
      // The guard of a new run stops it in time, and does not count when a Mac sleeps.
      const old = first.file === "repository" && first.started;
      if (!warned && old && Date.now() - old > longest * 1000) {
        say(
          `${nameOf(first)} work for more than ${duration(longest)}. If they hang, their owner can stop them. --now does not wait.`,
        );
        warned = true;
      }
    }
  } catch {
    say("cannot use the queue, so it does not wait.");
    return turn;
  }
}
