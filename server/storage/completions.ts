import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import {
  completion,
  type Completion,
  type CompletionEvent,
} from "../../shared/schema/completions.ts";
import { type Goal } from "../../shared/schema/goals.ts";
import { transaction } from "./transaction.ts";

// How many times an agent can change what it understood before the first one goes.
const mostGoals = 20;

// How long the pages have a result after the end of its task.
export const keptFor = 90 * 24 * 60 * 60_000;

// How each task without a pull request ended, and which launch each key belongs to. An older
// release does not read these tables, so they need no newer format.
export function openCompletions(path: At) {
  const db = openDatabase(path);
  const toRecords = createRows(completion);
  db.exec(`
    CREATE TABLE IF NOT EXISTS completions (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS endKeys (
      id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE
    ) STRICT;
  `);
  const one = db.kept(
    "SELECT id, record FROM completions WHERE id=?",
    toRecords,
  );
  const get = (id: string): Completion | undefined => one(id)[0];
  const select = (where: string) =>
    `SELECT id, record FROM completions WHERE ${where} ORDER BY rowid`;
  const last = "coalesce(json_extract(record, '$.events[#-1].kind'), '')";
  const isOpen = `${last} NOT IN ('completed', 'over')`;
  const every = db.kept(select("true"), toRecords);
  const open = db.kept(select(isOpen), toRecords);
  const replace = (value: Completion) =>
    db
      .prepare("UPDATE completions SET record=? WHERE id=?")
      .run(JSON.stringify(value), value.id);
  return {
    get,
    // The oldest first.
    list: () => every(),
    // The ones that are not over, which are few.
    open: () => open(),
    // What the pages have: also the ones that ended lately. With a task, only its own.
    shown(task?: Pick<Completion, "projectId" | "taskId">) {
      const since = new Date(Date.now() - keptFor).toISOString();
      const ofTask = `json_extract(record, '$.taskId')=? AND json_extract(record, '$.projectId')=?`;
      return toRecords(
        db
          .prepare(
            select(
              `(${isOpen} OR json_extract(record, '$.events[#-1].at') > ?) AND ${task ? ofTask : "true"}`,
            ),
          )
          .all(since, ...(task ? [task.taskId, task.projectId] : [])),
      );
    },
    // A start that is tried again keeps the first one.
    add(value: Completion) {
      db.prepare("INSERT OR IGNORE INTO completions VALUES (?,?)").run(
        value.id,
        JSON.stringify(value),
      );
    },
    // False when something else happened since `seen`, so that nothing happens twice.
    note(
      id: string,
      seen: Pick<Completion, "events">,
      event: CompletionEvent,
      more?: Partial<Pick<Completion, "restored">>,
    ) {
      let done = false;
      transaction(db, () => {
        const known = get(id);
        if (!known || known.events.length !== seen.events.length) return;
        const events = [...known.events, event];
        replace({ ...known, ...more, events, hold: undefined });
        done = true;
      });
      return done;
    },
    // It says nothing about the end of the task, so it is no event.
    addGoal(id: string, goal: Goal) {
      const known = get(id);
      if (known)
        replace({
          ...known,
          goals: [...(known.goals ?? []), goal].slice(-mostGoals),
        });
    },
    hold(
      id: string,
      seen: Pick<Completion, "events">,
      hold: Completion["hold"],
    ) {
      const known = get(id);
      if (known && known.events.length === seen.events.length)
        replace({ ...known, hold });
    },
    // Only the hash, so the database cannot give a key away. Each message to the agent has a
    // new key.
    saveKey(id: string, hash: string) {
      db.prepare("INSERT OR REPLACE INTO endKeys VALUES (?,?)").run(id, hash);
    },
    ownerOf(hash: string): string | undefined {
      const row = db.prepare("SELECT id FROM endKeys WHERE hash=?").get(hash);
      return row && z.string().parse(row.id);
    },
    // Whether Ducky asked the agent of this launch how its task ended.
    wasAsked: (id: string) =>
      !!db.prepare("SELECT 1 FROM endKeys WHERE id=?").get(id),
    close: () => db.close(),
  };
}

export type Completions = ReturnType<typeof openCompletions>;
