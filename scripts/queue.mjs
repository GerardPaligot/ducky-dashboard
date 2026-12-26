// One full run of the tests or of the proofs at a time on this Mac, for all the worktrees
// of this repository, in the order of arrival.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { root, shared } from "./git.mjs";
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

function open() {
  const folder = shared();
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, "queue-1.sqlite"), {
    timeout: 5000,
  });
  // `id` is the order of arrival, and is never used again.
  db.exec(`create table if not exists runs (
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

// Gives the run that this one waits for. Without one, this run started.
function step(db, id, anyway) {
  const gone = dead(
    db.prepare("select * from runs where ended is null and id <> ?").all(id),
  );
  db.exec("begin immediate");
  try {
    for (const row of gone)
      db.prepare(
        "update runs set ended = ?, result = 'killed' where id = ? and ended is null",
      ).run(Date.now(), row.id);
    const before = db
      .prepare(
        `select * from runs where ended is null and id <> ?
         and (started is not null or id < ?) order by started is null, id`,
      )
      .get(id, id);
    if (!before || anyway)
      db.prepare("update runs set started = ? where id = ?").run(
        Date.now(),
        id,
      );
    db.exec("commit");
    return before;
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

// Returns when the run can start, with what to call at its end. Waits at most `patience`
// seconds. It counts them, because a Mac that sleeps would start every run when it wakes.
export async function takeTurn(kind, { now = false, patience = 900 } = {}) {
  let db;
  let id;
  const leave = (result) => {
    try {
      if (id)
        db.prepare(
          "update runs set ended = ?, result = ? where id = ? and ended is null",
        ).run(Date.now(), result, id);
    } catch {
      // The next run sees that this process is gone.
    }
  };
  process.on("exit", () => leave("stopped"));
  try {
    db = open();
    if (!db) return leave;
    db.prepare("delete from runs where ended < ?").run(Date.now() - 30 * day);
    ({ lastInsertRowid: id } = db
      .prepare(
        "insert into runs (kind, place, pid, born, arrived) values (?, ?, ?, ?, ?)",
      )
      .run(
        kind,
        root,
        process.pid,
        starts([process.pid])?.get(process.pid) ?? null,
        Date.now(),
      ));
    let told;
    for (let waited = 0; ; waited++) {
      const anyway = now || waited >= patience;
      const before = step(db, id, anyway);
      if (!before) return leave;
      const run = `the ${before.kind} in ${before.place}`;
      if (now) say(`does not wait for ${run}.`);
      else if (anyway)
        say(
          `waited ${Math.round(patience / 60)} minutes for ${run}, and starts anyway.`,
        );
      else if (told !== before.id)
        say(
          before.started
            ? `waits for ${run}, which started at ${time(before.started)}.`
            : `waits for ${run}, which waits since ${time(before.arrived)}.`,
        );
      if (anyway) return leave;
      told = before.id;
      await sleep(1000);
    }
  } catch {
    say("cannot use the queue, so it does not wait.");
    return leave;
  }
}
