import { isHeldBack } from "../../shared/waiting.ts";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { lastCheck } from "../../shared/final.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { openChoice } from "../../shared/reviewer-choice.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type Check, type CheckEvent } from "../../shared/schema/checks.ts";
import { reviewPlace, type ReviewPlace } from "../../shared/schema/local.ts";
import { type ReviewerChoice } from "../../shared/schema/reviewer-choice.ts";
import { reviewRule, type ReviewRule } from "../../shared/schema/rules.ts";
import {
  run,
  stacking,
  stepId,
  workflow,
  type Run,
  type Workflow,
} from "../../shared/schema/workflows.ts";
import { resumedState } from "../../shared/workflows-runs.ts";
import {
  blockSince,
  lessons,
  raiseFormat,
  raiseForSteps,
  repairs,
  stacked,
} from "./format.ts";
import { moveEarly } from "./early.ts";
import { createParsed } from "./parsed.ts";
import { transaction } from "./transaction.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

const toRun = (row: Record<string, unknown>) => run.parse(recordOf(row));

const checked = run
  .pick({ id: true, projectId: true, title: true, checks: true })
  .extend({ pull: run.shape.pull.nullable() });

export type Checked = z.infer<typeof checked>;

// What a workflow waits for, since when. `none` while its agents work or Ducky does.
const move = z.object({
  runId: z.string(),
  at: z.iso.datetime(),
  step: stepId.nullable(),
  kind: z.enum(["place", "ci", "you", "none", "over"]),
});

export type Move = z.infer<typeof move>;

function moveOf({ dismissed, state }: Run): Pick<Move, "step" | "kind"> {
  const step = state.kind === "ready" ? null : state.step;
  if (dismissed) return { step, kind: "over" };
  if (state.kind !== "waiting") return { step, kind: "you" };
  const { ci, project, queue, you } = state;
  return {
    step,
    kind:
      you || project === "missing"
        ? "you"
        : ci
          ? "ci"
          : queue?.by || isHeldBack(queue)
            ? "place"
            : "none",
  };
}

// What a run works on: its task, the default branch of its project, or the rules of one
// lesson. Only the latest one of each counts.
const work = `coalesce(record ->> '$.taskId',
  iif(record ->> '$.repair' IS NOT NULL, 'repair ' || (record ->> '$.projectId'),
    iif(record ->> '$.lessons' IS NOT NULL, 'lessons ' || (record ->> '$.lessons'), id)))`;

// A task whose branch still has code of other ones that is not merged.
const startedEarly =
  "record ->> '$.early' IS NOT NULL AND record ->> '$.early.end' IS NULL";

const isWaiting = ({ dismissed, state }: Run) =>
  !dismissed && state.kind === "waiting";

const workOf = ({ id, lessons, projectId, repair, taskId }: Run) =>
  taskId ??
  (repair ? "repair " + projectId : lessons ? "lessons " + lessons : id);

export function saveWorkflow(db: DatabaseSync, value: Workflow) {
  raiseForSteps(db, value);
  db.prepare(
    "INSERT INTO workflows VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record",
  ).run(value.sourceId, JSON.stringify(value));
}

export const saveRule = (db: DatabaseSync, value: ReviewRule) =>
  void db
    .prepare("INSERT OR REPLACE INTO reviewRules VALUES (?,?)")
    .run(value.botId, JSON.stringify(value));

export const savePlace = (db: DatabaseSync, value: ReviewPlace) =>
  void db
    .prepare(
      "INSERT INTO reviewPlaces VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record",
    )
    .run(value.sourceId, JSON.stringify(value));

// What continues the work in each project, and the workflow of each task.
export function openWorkflows(path: string) {
  const parsedRun = createParsed(run);
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS workflowRuns (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- When each reviewer is needed. In a table of its own, because an older release
    -- cannot read a workflow with another field.
    CREATE TABLE IF NOT EXISTS reviewRules (
      botId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- Where the bots of each checkout review, for the same reason.
    CREATE TABLE IF NOT EXISTS reviewPlaces (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- The checkouts where the pull request of an early task opens on the one before it.
    CREATE TABLE IF NOT EXISTS stacking (sourceId TEXT PRIMARY KEY) STRICT;
    -- What each run waited for, for the results of the bots. A row for each change.
    CREATE TABLE IF NOT EXISTS runMoves (
      seq INTEGER PRIMARY KEY, runId TEXT NOT NULL, at TEXT NOT NULL,
      step TEXT, kind TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS runMovesOf ON runMoves(runId, seq);
    -- Nearly always empty, so each check can ask for them.
    CREATE INDEX IF NOT EXISTS earlyRuns ON workflowRuns(id) WHERE ${startedEarly};
  `);
  // Older releases cannot read several reviewers.
  raiseFormat(db, 3);
  const note = (value: Run) => {
    const { step, kind } = moveOf(value);
    db.prepare(
      `INSERT INTO runMoves (runId,at,step,kind) SELECT $id,$at,$step,$kind
      WHERE NOT EXISTS (SELECT 1 FROM runMoves WHERE step IS $step AND kind=$kind
        AND seq=(SELECT max(seq) FROM runMoves WHERE runId=$id))`,
    ).run({ id: value.id, at: new Date().toISOString(), step, kind });
  };
  const replace = (value: Run) => {
    // Each write can give an older answer its new form.
    value.blocks?.forEach((b) => raiseFormat(db, blockSince(b)));
    if (value.early?.opens) raiseFormat(db, stacked);
    db.prepare("UPDATE workflowRuns SET record=? WHERE id=?").run(
      JSON.stringify(value),
      value.id,
    );
    note(value);
  };
  const get = (id: string): Run | undefined => {
    const row = db
      .prepare("SELECT record FROM workflowRuns WHERE id=?")
      .get(id);
    return row && toRun(row);
  };
  // Changes the question about the reviewers that waits for an answer.
  const changeChoice = (
    id: string,
    choiceId: string,
    change: Pick<ReviewerChoice, "answer" | "failed" | "since">,
  ) => {
    const known = get(id);
    const open = known && isWaiting(known) && openChoice(known);
    if (!open || open.id !== choiceId) return false;
    const choices = [...known.choices!.slice(0, -1), { ...open, ...change }];
    replace({ ...known, choices });
    return true;
  };
  const places = (): ReviewPlace[] =>
    db
      .prepare("SELECT record FROM reviewPlaces ORDER BY rowid")
      .all()
      .map((row) => reviewPlace.parse(recordOf(row)));
  return {
    places,
    placeOf: (sourceId: string) => reviewPlaceOf(places(), sourceId),
    savePlace: (value: ReviewPlace) => savePlace(db, value),
    // Whether the pull request of an early task opens on the branch of the one before it.
    stacks: (sourceId: string) =>
      !!db.prepare("SELECT 1 FROM stacking WHERE sourceId=?").get(sourceId),
    setStacking(sourceId: string, on: boolean) {
      db.prepare(
        on
          ? "INSERT OR IGNORE INTO stacking VALUES (?)"
          : "DELETE FROM stacking WHERE sourceId=?",
      ).run(sourceId);
    },
    stacking: () =>
      z
        .array(stacking)
        .parse(
          db.prepare("SELECT sourceId FROM stacking ORDER BY rowid").all(),
        ),
    list: (): Workflow[] =>
      db
        .prepare("SELECT record FROM workflows ORDER BY rowid")
        .all()
        .map((row) => workflow.parse(recordOf(row))),
    save: (value: Workflow) => saveWorkflow(db, value),
    rules: (): ReviewRule[] =>
      db
        .prepare("SELECT record FROM reviewRules ORDER BY rowid")
        .all()
        .map((row) => reviewRule.parse(recordOf(row))),
    saveRule: (value: ReviewRule) => saveRule(db, value),
    // Without a rule, it always reviews.
    removeRule: (botId: string) =>
      void db.prepare("DELETE FROM reviewRules WHERE botId=?").run(botId),
    // Its triggers keep only their other bots.
    removeBot(id: string) {
      this.removeRule(id);
      for (const workflow of this.list()) {
        const {
          design,
          review = [],
          uses = {},
          fix,
          final,
          ci,
          conflicts,
          ...others
        } = workflow;
        if ([design, ...review, fix, final, ci, conflicts].includes(id)) {
          const left = review.filter((bot) => bot !== id);
          const { [id]: _, ...does } = uses;
          this.save({
            ...others,
            ...(left.length && { review: left }),
            ...(Object.keys(does).length && { uses: does }),
            ...(fix !== id && { fix }),
            ...(design !== id && { design }),
            ...(final !== id && { final }),
            ...(ci !== id && { ci }),
            ...(conflicts !== id && { conflicts }),
          });
        }
      }
    },
    // The latest one of each task, the latest repair of each project, and those that still
    // need something, also what the owner has to try after the merge, the latest first.
    runs: (): Run[] =>
      db
        .prepare(
          `SELECT id, record FROM workflowRuns
          WHERE json_extract(record, '$.dismissed') IS NULL
            OR (record ->> '$.checks[#-1].answer.toTry' IS NOT NULL
              AND record ->> '$.checks[#-1].tried' IS NULL
              AND record ->> '$.checks[#-1].events[#-1].kind' = 'merged')
            OR rowid IN
            (SELECT max(rowid) FROM workflowRuns GROUP BY ${work})
          ORDER BY rowid DESC`,
        )
        .all()
        .map((row) => parsedRun(row.id, row.record)),
    run: get,
    // Every one since this time, also those that `runs` leaves out, the oldest first.
    since: (at: string): Run[] =>
      db
        .prepare(
          "SELECT record FROM workflowRuns WHERE record ->> '$.createdAt' >= ? ORDER BY rowid",
        )
        .all(at)
        .map(toRun),
    // Every one whose bots review in Ducky, the oldest first. With an address in small
    // letters, only those of that pull request.
    inDucky: (url?: string): Run[] =>
      db
        .prepare(
          `SELECT record FROM workflowRuns WHERE record -> '$.next.local' IS NOT NULL
            AND ($url IS NULL OR lower(record ->> '$.pull.url') = $url)
          ORDER BY rowid`,
        )
        .all({ url: url ?? null })
        .map(toRun),
    // The pull requests of these runs, without reading their prompts.
    pullsSince: (at: string) =>
      db
        .prepare(
          `SELECT DISTINCT record ->> '$.projectId' AS projectId,
            record ->> '$.pull.number' AS number
          FROM workflowRuns WHERE record ->> '$.createdAt' >= ?
            AND record ->> '$.pull.number' IS NOT NULL`,
        )
        .all(at)
        .map((row) =>
          z.object({ projectId: z.string(), number: z.number() }).parse(row),
        ),
    // The number of the pull request of each older run, by its ID, in the same way.
    pullsBefore: (at: string) =>
      new Map(
        db
          .prepare(
            `SELECT id, record ->> '$.pull.number' AS number FROM workflowRuns
              WHERE record ->> '$.createdAt' < ?
                AND record ->> '$.pull.number' IS NOT NULL`,
          )
          .all(at)
          .map((row) => {
            const { id, number } = z
              .object({ id: z.string(), number: z.number() })
              .parse(row);
            return [id, number];
          }),
      ),
    // A run that is ready waits for CI first, and then for the owner.
    noteCi: (runId: string, pending: boolean) =>
      void db
        .prepare(
          `INSERT INTO runMoves (runId,at,step,kind) SELECT $id,$at,NULL,$kind
          WHERE EXISTS (SELECT 1 FROM runMoves WHERE step IS NULL AND kind=$before
            AND seq=(SELECT max(seq) FROM runMoves WHERE runId=$id))`,
        )
        .run({
          ...{ id: runId, at: new Date().toISOString() },
          ...(pending
            ? { before: "you", kind: "ci" }
            : { before: "ci", kind: "you" }),
        }),
    // What each run waited for, in order.
    moves: (): Move[] =>
      z
        .array(move)
        .parse(
          db
            .prepare("SELECT runId,at,step,kind FROM runMoves ORDER BY seq")
            .all(),
        ),
    // When it ended for good. Absent while the owner can still continue it.
    endedAt(runId: string): string | undefined {
      const row = db
        .prepare(
          "SELECT at, kind FROM runMoves WHERE runId=? ORDER BY seq DESC LIMIT 1",
        )
        .get(runId);
      return row?.kind === "over" ? z.string().parse(row.at) : undefined;
    },
    // Takes the place of the other ones of the task, or of the other repairs of the
    // project. The answer undoes it, for a launch that started nothing.
    add(value: Run) {
      const others = db
        .prepare(
          `SELECT record FROM workflowRuns WHERE ${work}=?
            AND json_extract(record, '$.dismissed') IS NULL`,
        )
        .all(workOf(value))
        .map(toRun);
      transaction(db, () => {
        for (const { state, ...other } of others)
          replace({
            ...other,
            state:
              state.kind === "waiting"
                ? {
                    kind: "stopped",
                    step: state.step,
                    reason: value.repair
                      ? "Another repair started."
                      : value.lessons
                        ? "Another agent started on the rules of the project."
                        : "Another agent started on this task.",
                    at: value.createdAt,
                  }
                : state,
            dismissed: true,
          });
        raiseForSteps(db, value.next);
        if (value.early?.opens) raiseFormat(db, stacked);
        if (!value.taskId) raiseFormat(db, value.lessons ? lessons : repairs);
        db.prepare("INSERT INTO workflowRuns VALUES (?,?)").run(
          value.id,
          JSON.stringify(value),
        );
        note(value);
      });
      return () =>
        transaction(db, () => {
          db.prepare("DELETE FROM workflowRuns WHERE id=?").run(value.id);
          db.prepare("DELETE FROM runMoves WHERE runId=?").run(value.id);
          others.forEach(replace);
        });
    },
    // Never one that ended. Only `resume` brings one back.
    change(id: string, value: Omit<Partial<Run>, "id">) {
      const known = get(id);
      if (known && !known.dismissed && known.state.kind !== "stopped")
        replace({ ...known, ...value });
    },
    // Every one that started early and does not have the merged code yet. In no order, which
    // would read the whole table.
    early: (): Run[] =>
      db
        .prepare(`SELECT record FROM workflowRuns WHERE ${startedEarly}`)
        .all()
        .map(toRun),
    // The earlier step started again, so its launch has another ID. What a later one started
    // from stays the same.
    moveEarly: (from: string, to: string) =>
      moveEarly(db, "workflowRuns", from, to),
    // Every one with an answer of its final check, the latest first, and without its
    // prompts.
    checked: (): Checked[] =>
      db
        .prepare(
          `SELECT json_object(
            'id', id, 'projectId', record ->> '$.projectId',
            'title', record ->> '$.title', 'pull', record -> '$.pull',
            'checks', record -> '$.checks') AS record
          FROM workflowRuns WHERE record -> '$.checks' IS NOT NULL
          ORDER BY rowid DESC`,
        )
        .all()
        .map((row) => checked.parse(recordOf(row))),
    // Adds a final check that starts next. It takes the place of one that never started.
    addCheck(id: string, value: Check) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind === "stopped") return;
      const others = (known.checks ?? []).filter(
        (c) => c.requestId !== value.requestId,
      );
      replace({ ...known, checks: [...others, value] });
    },
    // The answer of the agent of the last check, once.
    answer(id: string, requestId: string, answer: Check["answer"]) {
      const known = get(id);
      const last = known && lastCheck(known);
      if (last?.requestId === requestId && !last.answer)
        replace({
          ...known!,
          checks: [...known!.checks!.slice(0, -1), { ...last, answer }],
        });
    },
    // What happened after the last check, unless something else happened since `seen`.
    // Only a merge can still happen to a run that ended. `after` takes its place at once.
    note(
      id: string,
      seen: Check,
      event: CheckEvent,
      more?: Partial<Run>,
      after?: Check,
    ) {
      const known = get(id);
      const last = known && lastCheck(known);
      if (
        !known ||
        JSON.stringify(last) !== JSON.stringify(seen) ||
        (event.kind !== "merged" &&
          (known.dismissed || known.state.kind === "stopped"))
      )
        return false;
      const check = { ...seen, events: [...seen.events, event] };
      replace({
        ...known,
        ...more,
        checks: [
          ...known.checks!.slice(0, -1),
          check,
          ...(after ? [after] : []),
        ],
      });
      return true;
    },
    // Adds a question about the reviewers, before anything is sent. Only one waits at a time.
    addChoice(id: string, value: ReviewerChoice) {
      const known = get(id);
      if (!known || !isWaiting(known) || openChoice(known)) return;
      replace({ ...known, choices: [...(known.choices ?? []), value] });
    },
    // The answer of the Chief of Staff, once. False when nothing waits for it any more.
    answerChoice: (
      id: string,
      choiceId: string,
      answer: NonNullable<ReviewerChoice["answer"]>,
    ) => changeChoice(id, choiceId, { answer }),
    // Why it did not choose.
    failChoice: (id: string, choiceId: string, failed: string) =>
      changeChoice(id, choiceId, { failed }),
    // Since when the time for the answer runs. Without `since`, it does not run.
    clockChoice: (id: string, choiceId: string, since?: string) =>
      changeChoice(id, choiceId, { since }),
    // Adds a blocked agent, before anybody looks at it.
    addBlock(id: string, value: Block) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind === "stopped") return;
      const blocks = [...(known.blocks ?? []), value];
      // The owner asked for one message.
      replace({ ...known, blocks, again: undefined });
    },
    // Changes the last blocked agent, unless something else happened to it since `seen`.
    changeBlock(id: string, seen: Block, value: Block, more?: Partial<Run>) {
      const known = get(id);
      if (
        !known ||
        known.dismissed ||
        known.state.kind === "stopped" ||
        JSON.stringify(known.blocks?.at(-1)) !== JSON.stringify(seen)
      )
        return false;
      const blocks = [...known.blocks!.slice(0, -1), value];
      replace({ ...known, ...more, blocks });
      return true;
    },
    // Also for one that is over, because the owner tries it after the merge.
    setTried(id: string, requestId: string) {
      const known = get(id);
      if (!known) return;
      const tried = new Date().toISOString();
      replace({
        ...known,
        checks: known.checks?.map((c) =>
          c.requestId === requestId ? { ...c, tried } : c,
        ),
      });
    },
    // Also for one that stopped, because its reviewers go on.
    review(id: string, reviews: Run["reviews"]) {
      const known = get(id);
      if (known) replace({ ...known, reviews });
    },
    // Never one that the owner stopped, because that one is dismissed.
    // With `again`, the agent that stopped gets a message to go on.
    resume(id: string, again?: true) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind !== "stopped") return;
      const { step, at } = known.state;
      replace({
        ...known,
        state: resumedState(step),
        resumed: known.resumed ?? at ?? known.createdAt,
        // What waits for the last commit has its whole time again.
        ...{ unsure: undefined, seenHead: undefined, restored: undefined },
        again,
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
