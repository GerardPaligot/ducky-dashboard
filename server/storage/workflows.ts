import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  run,
  workflow,
  type Run,
  type Workflow,
} from "../../shared/schema/workflows.ts";
import { resumedState } from "../../shared/workflows.ts";
import { raiseFormat, raiseForReviewers } from "./format.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

const toRun = (row: Record<string, unknown>) => run.parse(recordOf(row));

// What continues the work in each project, and the workflow of each task.
export function openWorkflows(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS workflowRuns (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  // Older releases cannot read several reviewers.
  raiseFormat(db, 3);
  function transaction(write: () => void) {
    db.exec("BEGIN IMMEDIATE");
    try {
      write();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const replace = (value: Run) =>
    db
      .prepare("UPDATE workflowRuns SET record=? WHERE id=?")
      .run(JSON.stringify(value), value.id);
  const get = (id: string): Run | undefined => {
    const row = db
      .prepare("SELECT record FROM workflowRuns WHERE id=?")
      .get(id);
    return row && toRun(row);
  };
  return {
    list: (): Workflow[] =>
      db
        .prepare("SELECT record FROM workflows ORDER BY rowid")
        .all()
        .map((row) => workflow.parse(recordOf(row))),
    save(value: Workflow) {
      raiseForReviewers(db, value.review);
      db.prepare(
        "INSERT INTO workflows VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record",
      ).run(value.sourceId, JSON.stringify(value));
    },
    // Its triggers keep only their other bots.
    removeBot(id: string) {
      for (const { review = [], fix, conflicts, ...others } of this.list())
        if ([...review, fix, conflicts].includes(id)) {
          const left = review.filter((bot) => bot !== id);
          this.save({
            ...others,
            ...(left.length && { review: left }),
            ...(fix !== id && { fix }),
            ...(conflicts !== id && { conflicts }),
          });
        }
    },
    // The latest one of each task and those that still need something, the latest first.
    runs: (): Run[] =>
      db
        .prepare(
          `SELECT record FROM workflowRuns
          WHERE json_extract(record, '$.dismissed') IS NULL OR rowid IN
            (SELECT max(rowid) FROM workflowRuns
            GROUP BY json_extract(record, '$.taskId'))
          ORDER BY rowid DESC`,
        )
        .all()
        .map(toRun),
    run: get,
    // Takes the place of the other ones of the task. The answer undoes it, for a launch
    // that started nothing.
    add(value: Run) {
      const others = db
        .prepare(
          `SELECT record FROM workflowRuns WHERE json_extract(record, '$.taskId')=?
            AND json_extract(record, '$.dismissed') IS NULL`,
        )
        .all(value.taskId)
        .map(toRun);
      transaction(() => {
        for (const { state, ...other } of others)
          replace({
            ...other,
            state:
              state.kind === "waiting"
                ? {
                    kind: "stopped",
                    step: state.step,
                    reason: "Another agent started on this task.",
                    at: value.createdAt,
                  }
                : state,
            dismissed: true,
          });
        raiseForReviewers(db, value.next.review);
        db.prepare("INSERT INTO workflowRuns VALUES (?,?)").run(
          value.id,
          JSON.stringify(value),
        );
      });
      return () =>
        transaction(() => {
          db.prepare("DELETE FROM workflowRuns WHERE id=?").run(value.id);
          others.forEach(replace);
        });
    },
    // Never one that ended. Only `resume` brings one back.
    change(id: string, value: Omit<Partial<Run>, "id">) {
      const known = get(id);
      if (known && !known.dismissed && known.state.kind !== "stopped")
        replace({ ...known, ...value });
    },
    // Also for one that stopped, because its reviewers go on.
    review(id: string, reviews: Run["reviews"]) {
      const known = get(id);
      if (known) replace({ ...known, reviews });
    },
    // Never one that the owner stopped, because that one is dismissed.
    resume(id: string) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind !== "stopped") return;
      const { step, at } = known.state;
      replace({
        ...known,
        state: resumedState(step),
        resumed: known.resumed ?? at ?? known.createdAt,
        unsure: undefined,
      });
    },
    // Remembers whether the pull request of a stopped one is closed.
    markClosed(id: string, closed: boolean) {
      const known = get(id);
      if (
        known?.state.kind === "stopped" &&
        !known.dismissed &&
        !!known.state.closed !== closed
      )
        replace({
          ...known,
          state: { ...known.state, closed: closed || undefined },
        });
    },
    dismiss(id: string) {
      const known = get(id);
      if (known && known.state.kind !== "waiting")
        replace({ ...known, dismissed: true });
    },
    // Takes a ready one out of what needs the owner. It still watches for conflicts.
    see(id: string) {
      const known = get(id);
      if (known?.state.kind === "ready") replace({ ...known, seen: true });
    },
    close: () => db.close(),
  };
}

export type Workflows = ReturnType<typeof openWorkflows>;
