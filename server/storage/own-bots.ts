import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  ownQuestion,
  ownStart,
  projectEvent,
  type OwnQuestion,
  type OwnStart,
  type ProjectEvent,
  type SavedEvent,
} from "../../shared/schema/own-bots.ts";
import { type PlanState } from "../../shared/schema/plans.ts";
import { wasUsed } from "./harnesses.ts";
import { recordOf, recordsIn } from "./records.ts";
import { has } from "./starts-rows.ts";
import { transaction } from "./transaction.ts";

const eventRow = z.object({ id: z.number(), at: z.string() });

const stateRow = z.object({
  ...{ subject: z.string(), state: z.string() },
  ...{ turn: z.number(), day: z.string() },
});

// What Ducky last saw of one subject, and how many times it changed.
export type EventState = z.infer<typeof stateRow>;

// A subject that is new or that changed. Without an event, only its state is saved.
export type Change = { subject: string; state: string; event?: ProjectEvent };

const toEvent = (row: Record<string, unknown>): SavedEvent => ({
  ...projectEvent.parse(recordOf(row)),
  ...eventRow.parse(row),
});

const dayMs = 86_400_000;

// How long Ducky keeps an event, and the state of a subject that nobody sees any more.
const kept = { events: 30, states: 60 };

export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

// What happened in the projects, and what the bots with a job of the owner did about it. One
// connection, so an answer and its starts are one transaction.
export function openOwnBots(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS projectEvents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL,
      key TEXT NOT NULL, at TEXT NOT NULL, record TEXT NOT NULL,
      UNIQUE (projectId, key)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS eventStates (
      projectId TEXT NOT NULL, subject TEXT NOT NULL, state TEXT NOT NULL,
      turn INTEGER NOT NULL, day TEXT NOT NULL,
      PRIMARY KEY (projectId, subject)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ownCursors (
      projectId TEXT PRIMARY KEY, eventId INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ownQuestions (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ownStarts (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ownUsed (
      botId TEXT NOT NULL, eventId INTEGER NOT NULL,
      PRIMARY KEY (botId, eventId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ownPauses (botId TEXT PRIMARY KEY) STRICT;
  `);
  const questions = recordsIn<OwnQuestion>(db, "ownQuestions", ownQuestion);
  const starts = recordsIn<OwnStart>(db, "ownStarts", ownStart);
  const toQuestion = (row: Record<string, unknown>) =>
    ownQuestion.parse(recordOf(row));
  const toStart = (row: Record<string, unknown>) =>
    ownStart.parse(recordOf(row));
  const setCursor = (projectId: string, eventId: number) =>
    void db
      .prepare("INSERT OR REPLACE INTO ownCursors VALUES (?,?)")
      .run(projectId, eventId);
  const addStarts = (values: OwnStart[]) => {
    const use = db.prepare("INSERT INTO ownUsed VALUES (?,?)");
    for (const value of values) {
      starts.add(value);
      for (const id of value.events) use.run(value.botId, id);
    }
  };
  const planned = (id: string) => {
    const start = starts.get(id);
    return start?.state.kind === "planned" ? start : undefined;
  };
  return {
    // What the queue of the planned agents says about a start. One that it stopped is over.
    planned(id: string, plan: PlanState) {
      const start = planned(id);
      if (!start) return;
      starts.save({
        ...start,
        state:
          plan.kind === "stopped"
            ? {
                ...{ kind: "over", at: new Date().toISOString() },
                reason: plan.reason,
              }
            : { kind: "planned", plan },
      });
    },
    started(id: string) {
      const start = planned(id);
      if (start)
        starts.save({
          ...{ ...start, startedAt: new Date().toISOString() },
          state: { kind: "working" },
        });
    },
    // Once, at the first start with this table. A new installation asks before each start, and
    // one that was used before does not.
    adopt() {
      transaction(db, () => {
        if (has(db, "ownDefaults")) return;
        db.exec("CREATE TABLE ownDefaults (asks INTEGER NOT NULL) STRICT");
        db.prepare("INSERT INTO ownDefaults VALUES (?)").run(
          wasUsed(db) ? 0 : 1,
        );
      });
    },
    asks: () => !!db.prepare("SELECT asks FROM ownDefaults").get()?.asks,
    states: (projectId: string): Map<string, EventState> =>
      new Map(
        db
          .prepare(
            "SELECT subject, state, turn, day FROM eventStates WHERE projectId=?",
          )
          .all(projectId)
          .map((row) => stateRow.parse(row))
          .map((state) => [state.subject, state]),
      ),
    // The new states with their events, all of them or none. `seen` did not change.
    note(projectId: string, changes: Change[], seen: string[], now: number) {
      if (!changes.length && !seen.length) return;
      const day = dayOf(now);
      const at = new Date(now).toISOString();
      const find = db.prepare(
        "SELECT state, turn FROM eventStates WHERE projectId=? AND subject=?",
      );
      const save = db.prepare(
        "INSERT OR REPLACE INTO eventStates VALUES (?,?,?,?,?)",
      );
      const add = db.prepare(
        "INSERT OR IGNORE INTO projectEvents (projectId, key, at, record) VALUES (?,?,?,?)",
      );
      const touch = db.prepare(
        "UPDATE eventStates SET day=? WHERE projectId=? AND subject=?",
      );
      transaction(db, () => {
        for (const subject of seen) touch.run(day, projectId, subject);
        for (const { event, state, subject } of changes) {
          const known = find.get(projectId, subject);
          if (known?.state === state) continue;
          const turn = Number(known?.turn ?? 0) + 1;
          save.run(projectId, subject, state, turn, day);
          if (event)
            add.run(
              ...[projectId, `${subject}:${state}:${turn}`, at],
              JSON.stringify(event),
            );
        }
      });
    },
    events: (ids: number[]): SavedEvent[] =>
      db
        .prepare(
          "SELECT * FROM projectEvents WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id",
        )
        .all(JSON.stringify(ids))
        .map(toEvent),
    // The last one about a subject, whose key begins with it.
    lastOf(projectId: string, subject: string): SavedEvent | undefined {
      const row = db
        .prepare(
          "SELECT * FROM projectEvents WHERE projectId=? AND substr(key, 1, ?)=? ORDER BY id DESC LIMIT 1",
        )
        .get(projectId, subject.length + 1, subject + ":");
      return row && toEvent(row);
    },
    // The oldest ones after a cursor.
    eventsAfter: (
      projectId: string,
      { after, most, since }: { after: number; most: number; since: number },
    ): SavedEvent[] =>
      db
        .prepare(
          "SELECT * FROM projectEvents WHERE projectId=? AND id>? AND at>=? ORDER BY id LIMIT ?",
        )
        .all(projectId, after, new Date(since).toISOString(), most)
        .map(toEvent),
    // The newest ones, the oldest of them first.
    eventsSince: (
      projectId: string,
      { most, since }: { most: number; since: number },
    ): SavedEvent[] =>
      db
        .prepare(
          "SELECT * FROM projectEvents WHERE projectId=? AND at>=? ORDER BY id DESC LIMIT ?",
        )
        .all(projectId, new Date(since).toISOString(), most)
        .map(toEvent)
        .reverse(),
    newestEvent: (projectId: string): number =>
      Number(
        db
          .prepare("SELECT max(id) AS id FROM projectEvents WHERE projectId=?")
          .get(projectId)?.id ?? 0,
      ),
    cursor: (projectId: string): number =>
      Number(
        db
          .prepare("SELECT eventId FROM ownCursors WHERE projectId=?")
          .get(projectId)?.eventId ?? 0,
      ),
    setCursor,
    questions: {
      ...questions,
      // Those that a check still has to follow, the oldest first.
      open: (): OwnQuestion[] =>
        db
          .prepare(
            "SELECT record FROM ownQuestions WHERE record ->> '$.cleared' IS NULL ORDER BY rowid",
          )
          .all()
          .map(toQuestion),
      // The last ones of a project that were no trial, the latest first.
      latest: (projectId: string, most = 1): OwnQuestion[] =>
        db
          .prepare(
            `SELECT record FROM ownQuestions
              WHERE projectId=? AND record ->> '$.trial' IS NULL
              ORDER BY rowid DESC LIMIT ?`,
          )
          .all(projectId, most)
          .map(toQuestion),
      // The last ones whose answer refused this bot, the latest first.
      refusing: (botId: string, most: number): OwnQuestion[] =>
        db
          .prepare(
            `SELECT record FROM ownQuestions
              WHERE record ->> '$.trial' IS NULL AND EXISTS (
                SELECT 1 FROM json_each(record, '$.answer.no')
                WHERE value ->> '$.bot' = ?)
              ORDER BY rowid DESC LIMIT ?`,
          )
          .all(botId, most)
          .map(toQuestion),
    },
    // A question and the events that it read, both or none.
    ask(value: OwnQuestion, cursor?: number) {
      transaction(db, () => {
        questions.add(value);
        if (cursor !== undefined) setCursor(value.projectId, cursor);
      });
    },
    starts: {
      ...starts,
      // Those that are not over, the oldest first.
      open: (): OwnStart[] =>
        db
          .prepare(
            "SELECT record FROM ownStarts WHERE record ->> '$.state.kind' <> 'over' ORDER BY rowid",
          )
          .all()
          .map(toStart),
      // The last ones of a bot, the latest first.
      by: (botId: string, most: number): OwnStart[] =>
        db
          .prepare(
            "SELECT record FROM ownStarts WHERE record ->> '$.botId' = ? ORDER BY rowid DESC LIMIT ?",
          )
          .all(botId, most)
          .map(toStart),
      // How many the Chief of Staff really started for a bot since then.
      startedSince: (botId: string, since: number): number =>
        Number(
          db
            .prepare(
              `SELECT count(*) AS count FROM ownStarts
                WHERE record ->> '$.botId' = ? AND record ->> '$.by' = 'chief'
                AND record ->> '$.startedAt' >= ?`,
            )
            .get(botId, new Date(since).toISOString())!.count,
        ),
      // The one with this work.
      ofTask(taskId: string): OwnStart | undefined {
        const row = db
          .prepare(
            "SELECT record FROM ownStarts WHERE record ->> '$.taskId' = ?",
          )
          .get(taskId);
        return row && toStart(row);
      },
    },
    // An answer with its starts and the events that they used, all of them or none. A click
    // has no question.
    take(added: OwnStart[], question?: OwnQuestion) {
      transaction(db, () => {
        if (question) questions.save(question);
        addStarts(added);
      });
    },
    usedBy: (botId: string): Set<number> =>
      new Set(
        db
          .prepare("SELECT eventId FROM ownUsed WHERE botId=?")
          .all(botId)
          .map((row) => Number(row.eventId)),
      ),
    paused: (): string[] =>
      db
        .prepare("SELECT botId FROM ownPauses ORDER BY rowid")
        .all()
        .map((row) => String(row.botId)),
    setPaused: (botId: string, paused: boolean) =>
      void db
        .prepare(
          paused
            ? "INSERT OR IGNORE INTO ownPauses VALUES (?)"
            : "DELETE FROM ownPauses WHERE botId=?",
        )
        .run(botId),
    // A start stays, because it says later whose work something is.
    clean(now: number) {
      const old = new Date(now - kept.events * dayMs).toISOString();
      transaction(db, () => {
        db.prepare(
          "DELETE FROM ownUsed WHERE eventId IN (SELECT id FROM projectEvents WHERE at<?)",
        ).run(old);
        db.prepare("DELETE FROM projectEvents WHERE at<?").run(old);
        db.prepare(
          "DELETE FROM ownQuestions WHERE record ->> '$.createdAt' < ? AND record ->> '$.cleared' IS NOT NULL",
        ).run(old);
        db.prepare("DELETE FROM eventStates WHERE day<?").run(
          dayOf(now - kept.states * dayMs),
        );
      });
    },
    close: () => db.close(),
  };
}

export type OwnBots = ReturnType<typeof openOwnBots>;
