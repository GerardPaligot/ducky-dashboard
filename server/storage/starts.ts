import { written } from "../../shared/schema/written.ts";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { blockLaunches } from "../../shared/blocked.ts";
import { completionLaunches, isOver } from "../../shared/completions.ts";
import { checkLaunches } from "../../shared/final.ts";
import { completion } from "../../shared/schema/completions.ts";
import { firstOf } from "../../shared/launch.ts";
import { design, type Design } from "../../shared/schema/designs.ts";
import { early, type Early } from "../../shared/schema/early.ts";
import { type ApprovedLaunch, assignment } from "../../shared/schema/launch.ts";
import {
  localFinding,
  localReview,
  localWork,
  type LocalWork,
} from "../../shared/schema/local.ts";
import { localReport } from "../../shared/schema/reports.ts";
import { plan, type Plan, type PlanState } from "../../shared/schema/plans.ts";
import { publication } from "../../shared/schema/publish.ts";
import {
  roadmap,
  type Roadmap,
  type Step,
} from "../../shared/schema/roadmaps.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { talk } from "../../shared/schema/talks.ts";
import { run, type Run, type StepId } from "../../shared/schema/workflows.ts";
import { hasStarted, inOrder, withoutLeft } from "../../shared/roadmaps.ts";
import { triggers } from "../../shared/workflows-bots.ts";
import { canShare } from "../../shared/workflows-steps.ts";
import { restoredReason } from "../../shared/workflows-words.ts";
import {
  blockSince,
  canWaitLong,
  designs as designFormat,
  early as earlyFormat,
  endings,
  formatOf,
  knowsLaunch,
  knowsUse,
  longWaits,
  mostWaits,
  raiseFormat,
  talks,
} from "./format.ts";
import { setPaused } from "./plans.ts";

type Row = Record<string, SQLOutputValue>;

// The launches and the messages. They are the only proof that a step started.
const proofs = { assignments: assignment, publications: publication };

type Proofs = keyof typeof proofs;

// What the owner starts by hand with these uses stands for a step.
const ownUses: ProfileId[] = [
  "findings-fixer",
  ...triggers.flatMap((t) => t.uses),
];

const has = (db: DatabaseSync, table: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table);

const recordOf = (row: Row): unknown =>
  JSON.parse(z.string().parse(row.record));

const proofOf = (db: DatabaseSync, table: Proofs, id: string) =>
  db.prepare(`SELECT * FROM ${table} WHERE requestId=?`).get(id);

const projectsOf = (db: DatabaseSync) =>
  db
    .prepare("SELECT id FROM projects")
    .all()
    .map((p) => p.id);

// The workflows that can still start something, also when the owner resumes them.
const liveRuns = (db: DatabaseSync): Run[] =>
  !has(db, "workflowRuns")
    ? []
    : db
        .prepare(
          "SELECT record FROM workflowRuns WHERE json_extract(record, '$.dismissed') IS NULL",
        )
        .all()
        .map((row) => run.parse(recordOf(row)))
        .filter(
          ({ next, state }) =>
            state.kind !== "ready" || !!next.conflicts || !!next.final,
        );

const plansOf = (db: DatabaseSync): Plan[] =>
  !has(db, "plans")
    ? []
    : db
        .prepare("SELECT record FROM plans")
        .all()
        .map((row) => plan.parse(recordOf(row)));

const roadmapsOf = (db: DatabaseSync): Roadmap[] =>
  !has(db, "roadmaps")
    ? []
    : db
        .prepare("SELECT record FROM roadmaps")
        .all()
        .map((row) => roadmap.parse(recordOf(row)))
        .filter(({ state }) => state.kind !== "refused");

// The waits that an older release can read, whichever steps the owner leaves out there.
function shortWaits(steps: Step[]) {
  const kept: Step[] = [];
  for (const step of inOrder(steps)) {
    let short: Step = { ...step, after: [] };
    for (const wait of step.after) {
      const next = { ...short, after: [...short.after, wait] };
      if (mostWaits([...kept, next]).get(step.key)! <= longWaits.before)
        short = next;
    }
    kept.push(short);
  }
  return kept;
}

// The same plan for a release that cannot read a long wait. Nothing without an approval,
// because the lead can send it again.
function shortened({ steps, ...rest }: Roadmap): Roadmap | undefined {
  if (rest.state.kind === "proposed" || rest.state.kind === "refused") return;
  const now = withoutLeft(steps);
  const kept = shortWaits(now);
  const reason =
    "This version of Ducky cannot keep all that this step waited for. Check that those steps are done, then try again.";
  return {
    ...rest,
    steps: steps.map((step) => {
      const waitsOf = (list: Step[]) =>
        list.find((s) => s.key === step.key)?.after ?? [];
      const short = { ...step, after: waitsOf(kept) };
      const { state } = step;
      if (waitsOf(now).length === short.after.length || hasStarted(state))
        return short;
      return {
        ...short,
        state:
          "reason" in state
            ? { ...state, reason: `${state.reason} ${reason}` }
            : { kind: "stopped", reason },
      };
    }),
  };
}

// The plans of the leads say what the owner approved, stopped or tried again since the
// copy, so the later ones take the place of those in the copy.
function takeRoadmaps(db: DatabaseSync, theirs: DatabaseSync) {
  if (!has(db, "roadmaps")) return;
  // A release that does not know them started none of their steps.
  if (!has(theirs, "roadmaps")) return;
  const rows = theirs
    .prepare("SELECT id, record FROM roadmaps ORDER BY rowid")
    .all();
  const linked = projectsOf(db);
  db.exec("DELETE FROM roadmaps");
  const add = db.prepare("INSERT INTO roadmaps VALUES (?,?)");
  const format = formatOf(db);
  const isOlder = format < longWaits.format;
  let lost = false;
  for (const row of rows) {
    const value = roadmap.parse(recordOf(row));
    // Its project was added after the copy, so no page can show its plan.
    if (!linked.includes(value.projectId))
      lost ||= value.state.kind === "running";
    // The older release cannot read a use or a wait that it does not know.
    else if (
      !value.steps.every(
        ({ after, launch }) =>
          knowsLaunch(format, launch) &&
          (format >= earlyFormat || after.every((a) => a.until !== "code")),
      )
    )
      lost ||= value.state.kind === "running";
    else if (isOlder && canWaitLong(value.steps)) {
      const short = shortened(value);
      if (short) add.run(row.id, JSON.stringify(short));
    } else add.run(row.id, row.record);
  }
  return lost;
}

// The conversations of the tasks, with their keys. Each launch is the proof that one started,
// so without them the task would get a second one.
function takeTalks(db: DatabaseSync, theirs: DatabaseSync) {
  // An older release never made this table, and does not get them.
  if (!has(db, "talks") || !has(theirs, "talks")) return [];
  const linked = projectsOf(db);
  db.exec("DELETE FROM talks; DELETE FROM talkKeys");
  const taken: string[] = [];
  for (const row of theirs
    .prepare("SELECT * FROM talks ORDER BY rowid")
    .all()) {
    const { id, projectId } = talk.parse(recordOf(row));
    if (!linked.includes(projectId)) continue;
    insert(db, "talks", row);
    taken.push(id);
  }
  if (taken.length) raiseFormat(db, talks);
  for (const row of theirs
    .prepare(
      "SELECT * FROM talkKeys WHERE talkId IN (SELECT value FROM json_each(?))",
    )
    .all(JSON.stringify(taken)))
    insert(db, "talkKeys", row);
  return taken;
}

const designsOf = (db: DatabaseSync): Design[] =>
  !has(db, "designs")
    ? []
    : db
        .prepare("SELECT record FROM designs")
        .all()
        .map((row) => design.parse(recordOf(row)));

// The designs say what was approved, read and sent since the copy, so the later ones take
// the place of those in the copy.
function takeDesigns(db: DatabaseSync, theirs: DatabaseSync) {
  if (!has(db, "designs") || !has(theirs, "designs")) return;
  const format = formatOf(db);
  const linked = projectsOf(db);
  db.exec("DELETE FROM designs");
  for (const row of theirs
    .prepare("SELECT * FROM designs ORDER BY rowid")
    .all()) {
    const known = design.parse(recordOf(row));
    const { build, id, projectId } = known;
    if (!linked.includes(projectId) || !knowsLaunch(format, build)) continue;
    insert(db, "designs", row);
    const blocks = readable(known, format);
    if (blocks.length !== (known.blocks?.length ?? 0))
      db.prepare(
        "UPDATE designs SET record=json_set(record, '$.blocks', json(?)) WHERE id=?",
      ).run(JSON.stringify(blocks), id);
  }
}

// The blocked agents that a release of this format can read.
const readable = ({ blocks = [] }: Pick<Run, "blocks">, format: number) =>
  blocks.filter((b) => blockSince(b) <= format);

// The launches and the messages of a design. An older release does not know the last ones.
const idsOfDesign = (
  { blocks, checks = [], id, opinions = [], returns = [] }: Design,
  format: number,
) =>
  [
    ...blockLaunches({ blocks }),
    ...[id, ...opinions.flatMap((o) => [o.id, o.message])],
    ...(format < designFormat
      ? []
      : [
          ...checks.flatMap((c) => [c.id, c.sent]),
          ...returns.flatMap((r) => [r.id, r.go]),
        ]),
  ].filter((step) => step !== undefined);

// How the tasks without a pull request ended, with the keys of their agents. Without them,
// the same result could be checked or published twice.
function takeCompletions(db: DatabaseSync, theirs: DatabaseSync) {
  if (!has(db, "completions") || !has(theirs, "completions")) return [];
  const linked = projectsOf(db);
  db.exec("DELETE FROM completions; DELETE FROM endKeys");
  const format = formatOf(db);
  const launches: string[] = [];
  for (const row of theirs
    .prepare("SELECT * FROM completions ORDER BY rowid")
    .all()) {
    const value = completion.parse(recordOf(row));
    if (!linked.includes(value.projectId)) continue;
    const launch = proofOf(theirs, "assignments", value.id);
    // An older release cannot read what this use answers.
    if (launch && !knowsUse(format, assignment.parse(recordOf(launch)).profile))
      continue;
    insert(db, "completions", row);
    launches.push(...completionLaunches(value));
    if (value.events.some((e) => e.kind === "checking"))
      raiseFormat(db, endings);
  }
  for (const row of theirs.prepare("SELECT * FROM endKeys").all())
    insert(db, "endKeys", row);
  return launches;
}

// Ducky checks and completes none of them until the owner resumes it, because the copy does
// not say what it already wrote.
function holdCompletions(db: DatabaseSync) {
  if (!has(db, "completions")) return;
  for (const row of db.prepare("SELECT record FROM completions").all()) {
    const value = completion.parse(recordOf(row));
    if (!isOver(value))
      db.prepare("UPDATE completions SET record=? WHERE id=?").run(
        JSON.stringify({ ...value, restored: true }),
        value.id,
      );
  }
}

const setState = (db: DatabaseSync, id: string, state: PlanState) =>
  db
    .prepare(
      "UPDATE plans SET record=json_set(record, '$.state', json(?)) WHERE id=?",
    )
    .run(JSON.stringify(state), id);

// The other release can have more columns.
function insert(
  db: DatabaseSync,
  table: string,
  row: Row,
  or: "" | "OR REPLACE" = "",
) {
  const names = db
    .prepare("SELECT name FROM pragma_table_info(?)")
    .all(table)
    .map(({ name }) => String(name))
    .filter((name) => name in row);
  db.prepare(
    `INSERT ${or} INTO ${table} (${names.join()}) VALUES (${names.map(() => "?").join()})`,
  ).run(...names.map((name) => row[name]));
}

function pause(db: DatabaseSync) {
  // The owner may have paused them before.
  if (has(db, "plansPaused") && !db.prepare("SELECT 1 FROM plansPaused").get())
    setPaused(
      db,
      true,
      "It was restored from a copy, and cannot tell what it already started. Check your tasks first.",
    );
}

// The steps that may have started without a trace: a message to the author, or a reviewer
// that can share a worktree. Any other bot works in a new one, whose branch prevents a
// second start.
function unsureOf(
  db: DatabaseSync,
  { early, local, next, pull, result, skipped, state }: Run,
) {
  const asked = (table: Proofs, id: string) =>
    has(db, table) && !!proofOf(db, table, id);
  const { open, review, fix, conflicts } = next;
  const over = !!result || state.kind === "ready";
  const found: StepId[] = [];
  if (
    next.local &&
    !over &&
    !local?.commit &&
    !asked("publications", next.local.requestId)
  )
    found.push("commit");
  // Each message has its own ID here too.
  if (early && !early.end && !over) found.push("update");
  if (open && !over && !pull && !asked("publications", open.requestId))
    found.push("open");
  if (
    !over &&
    review?.some(
      (r) =>
        canShare(r) &&
        // Only a click starts it.
        !skipped?.reasons[r.requestId] &&
        !asked("assignments", r.requestId),
    )
  )
    found.push("review");
  if (
    fix &&
    !over &&
    // Each message about findings in Ducky has its own ID, which the copy does not know.
    (next.local || (!fix.bot && !asked("assignments", fix.requestId)))
  )
    found.push("fix");
  if (
    conflicts &&
    !conflicts.bot &&
    conflicts.requestIds.some((id) => !asked("assignments", id))
  )
    found.push("conflicts");
  return found;
}

function holdRuns(db: DatabaseSync, runs: Run[]) {
  for (const value of runs) {
    const { id, state, unsure: known = [] } = value;
    const found = unsureOf(db, value).filter((step) => !known.includes(step));
    if (!found.length) continue;
    const reason = restoredReason(found);
    const held: Run["state"] =
      state.kind === "ready"
        ? state
        : state.kind === "stopped"
          ? { ...state, reason: `${state.reason} ${reason}` }
          : {
              ...{ kind: "stopped", step: state.step, reason },
              at: new Date().toISOString(),
            };
    db.prepare(
      "UPDATE workflowRuns SET record=json_set(record, '$.state', json(?), '$.unsure', json(?)) WHERE id=?",
    ).run(JSON.stringify(held), JSON.stringify([...known, ...found]), id);
  }
}

// Who merges, who answers a blocked agent and who approves a design, stays only where the
// replaced database says exactly the same. Elsewhere the owner can have taken it back since
// the copy, so Ducky does none of them until the owner allows it again.
const rights = ["merging", "answering", "approving"] as const;

function settleRights(db: DatabaseSync, theirs?: DatabaseSync) {
  for (const table of rights) settleRight(db, table, theirs);
  keepAnswers(db, theirs);
  takeApprovers(db, theirs);
}

// A checkout does as My team without a choice of its own, so one that the owner undid since the
// copy, or one that is only in the replaced database, must not give the right back.
function keepAnswers(db: DatabaseSync, theirs?: DatabaseSync) {
  if (!has(db, "answering") || !theirs || !has(theirs, "answering")) return;
  for (const { sourceId } of theirs
    .prepare("SELECT sourceId FROM answering")
    .all())
    db.prepare(
      "INSERT INTO answering VALUES (?1, json_object('sourceId', ?1, 'by', 'you')) ON CONFLICT DO NOTHING",
    ).run(sourceId);
}

// Without a choice, the Chief of Staff approves the designs. So the owner approves them where
// the replaced database says it, and everywhere when nobody can read it.
function takeApprovers(db: DatabaseSync, theirs?: DatabaseSync) {
  if (!has(db, "approving")) return;
  const own = !theirs
    ? db.prepare("SELECT DISTINCT sourceId FROM projects").all()
    : has(theirs, "approving")
      ? theirs
          .prepare(
            "SELECT sourceId FROM approving WHERE json_extract(record, '$.by')='you'",
          )
          .all()
      : [];
  for (const { sourceId } of own)
    db.prepare("INSERT OR REPLACE INTO approving VALUES (?,?)").run(
      sourceId,
      JSON.stringify({ sourceId, by: "you" }),
    );
}

function settleRight(
  db: DatabaseSync,
  table: (typeof rights)[number],
  theirs?: DatabaseSync,
) {
  if (!has(db, table)) return;
  const same =
    theirs && has(theirs, table)
      ? theirs
          .prepare(`SELECT record FROM ${table}`)
          .all()
          .map((row) => row.record)
      : [];
  db.prepare(
    `UPDATE ${table} SET record=json_remove(json_set(record, '$.by', 'you'), '$.since')
      WHERE record NOT IN (SELECT value FROM json_each(?))`,
  ).run(JSON.stringify(same));
}

// Each final check, and each answer to a blocked agent, waits until the owner resumed its
// workflow, because it can be from before the copy.
function holdAnswers(db: DatabaseSync, theirs?: DatabaseSync) {
  settleRights(db, theirs);
  holdCompletions(db);
  for (const { id, next, unsure = [] } of liveRuns(db)) {
    db.prepare(
      "UPDATE workflowRuns SET record=json_set(record, '$.restored', json('true')) WHERE id=?",
    ).run(id);
    if (next.final && !unsure.includes("final"))
      db.prepare(
        "UPDATE workflowRuns SET record=json_set(record, '$.unsure', json(?)) WHERE id=?",
      ).run(JSON.stringify([...unsure, "final"]), id);
  }
  // One that its builder brought back has an end, and its designer can ask something too.
  if (has(db, "designs"))
    db.exec(
      `UPDATE designs SET record=json_set(record, '$.restored', json('true'))
        WHERE json_extract(record, '$.end') IS NULL
        OR json_extract(record, '$.returns') IS NOT NULL`,
    );
}

// Nothing tells what started since the copy.
function hold(db: DatabaseSync) {
  const runs = liveRuns(db);
  holdRuns(db, runs);
  if (
    runs.length ||
    plansOf(db).length ||
    roadmapsOf(db).some((r) => r.state.kind === "running")
  )
    pause(db);
}

type Work = Pick<ApprovedLaunch, "designer" | "requestId" | "workflow">;

const idsOf = (
  { designer, requestId, workflow = {} }: Work,
  { sends = [] }: LocalWork = {},
  improved: Run["improved"] = [],
  updates: Early["sends"] = [],
) => {
  const { local, open, review = [], fix, conflicts } = workflow;
  return [
    ...[
      designer?.requestId,
      requestId,
      local?.requestId,
      open?.requestId,
      fix?.requestId,
    ],
    ...[...sends, ...improved, ...updates].map((s) => s.requestId),
    ...review.map((r) => r.requestId),
    ...(conflicts?.requestIds ?? []),
  ].filter((step) => step !== undefined);
};

const locals = [
  "localReviews",
  "localFindings",
  "localFixes",
  "localReports",
] as const;

const localIds = z.object({
  next: z.object({ review: z.array(z.object({ requestId: z.uuid() })) }),
});

// The messages about the findings and the merged code, and the reviewers that started again,
// got their IDs since the copy. Without them, nothing tells that they started.
function takeLocalIds(db: DatabaseSync, theirs: DatabaseSync) {
  for (const { id, next } of liveRuns(db)) {
    if (!next.local) continue;
    const row = theirs
      .prepare("SELECT record FROM workflowRuns WHERE id=?")
      .get(id);
    if (!row) continue;
    const since = z
      .object({ local: localWork.optional(), early: early.optional() })
      .parse(recordOf(row));
    const ids = localIds.safeParse(recordOf(row)).data?.next.review ?? [];
    const review = next.review?.map((step, i) => ({ ...step, ...ids[i] }));
    db.prepare(
      "UPDATE workflowRuns SET record=json_patch(record, ?) WHERE id=?",
    ).run(JSON.stringify({ ...since, next: { review } }), id);
  }
}

// What the bots found and answered since the copy. Without its run, nothing shows it.
function takeLocal(db: DatabaseSync, theirs: DatabaseSync) {
  for (const table of locals) {
    if (!has(db, table) || !has(theirs, table)) continue;
    for (const row of theirs.prepare(`SELECT * FROM ${table}`).all()) {
      if (
        "runId" in row &&
        !db.prepare("SELECT 1 FROM workflowRuns WHERE id=?").get(row.runId)
      )
        continue;
      if (table === "localReviews") localReview.parse(recordOf(row));
      if (table === "localFindings") localFinding.parse(recordOf(row));
      if (table === "localReports") localReport.parse(recordOf(row));
      insert(db, table, row, "OR REPLACE");
    }
  }
}

// When a run ended, and what it waited for. The record alone does not say it.
function takeMoves(db: DatabaseSync, theirs: DatabaseSync, id: string) {
  if (!has(db, "runMoves") || !has(theirs, "runMoves")) return;
  db.prepare("DELETE FROM runMoves WHERE runId=?").run(id);
  for (const { seq: _, ...row } of theirs
    .prepare("SELECT * FROM runMoves WHERE runId=? ORDER BY seq")
    .all(id))
    insert(db, "runMoves", row);
}

// What the owner wrote for the work without a task list. Nothing else has it.
function takeWritten(db: DatabaseSync, theirs: DatabaseSync) {
  if (!has(db, "writtenWorks") || !has(theirs, "writtenWorks")) return;
  for (const row of theirs.prepare("SELECT * FROM writtenWorks").all()) {
    written.parse(recordOf(row));
    insert(db, "writtenWorks", row, "OR REPLACE");
  }
}

// Takes from the replaced database what started since the copy.
function compare(db: DatabaseSync, theirs: DatabaseSync, tried: boolean) {
  if (theirs.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
    throw Error("The replaced database is damaged.");
  // A release that stopped before it made its tables asked for nothing.
  const lacks = (table: string) => tried && !has(theirs, table);
  const find = (table: "plans" | "workflowRuns", id: string) => {
    const row =
      !lacks(table) &&
      theirs.prepare(`SELECT record FROM ${table} WHERE id=?`).get(id);
    return row ? recordOf(row) : undefined;
  };
  const format = formatOf(db);
  takeWritten(db, theirs);
  // Its steps stay as in the copy, because the release that goes live wrote them there. It
  // may not know every blocked agent, or their launches.
  const findRun = (id: string) => {
    const found = find("workflowRuns", id);
    if (!found) return;
    const value = run.omit({ next: true }).parse(found);
    const blocks = readable(value, format);
    return { ...value, blocks: blocks.length ? blocks : undefined };
  };
  if (!lacks("workflowRuns")) takeLocalIds(db, theirs);
  const runs = liveRuns(db);
  const plans = plansOf(db);
  const lost = !tried && takeRoadmaps(db, theirs);
  if (!tried) takeDesigns(db, theirs);
  const designs = designsOf(db);
  const launches = [
    ...roadmapsOf(db).flatMap(({ message, steps }) => [
      ...steps.map((s) => s.launch),
      ...(message ? [message.launch] : []),
    ]),
    ...designs.map((d) => d.build),
  ];
  const steps = [
    ...runs.map(({ early, id, improved, next, local }) =>
      idsOf({ requestId: id, workflow: next }, local, improved, early?.sends),
    ),
    // Only the replaced database knows the checks since the copy.
    ...runs.map((r) => (r.next.final ? checkLaunches(findRun(r.id) ?? r) : [])),
    ...runs.map((r) => blockLaunches(findRun(r.id) ?? r)),
    ...plans.map(({ request }) => idsOf(request)),
    ...launches.map((l) => idsOf(l)),
    ...designs.map((d) => idsOfDesign(d, format)),
    takeTalks(db, theirs),
    takeCompletions(db, theirs),
  ].flat();
  // Of the other launches, an older release may not know the use or the project.
  const known = ownUses.filter((use) => knowsUse(format, use));
  const projects = projectsOf(db);
  const wanted: Record<Proofs, () => Row[]> = {
    assignments: () =>
      theirs
        .prepare(
          `SELECT * FROM assignments WHERE requestId IN (SELECT value FROM json_each(?))
            OR (json_extract(record, '$.workflow') IS NULL
              AND json_extract(record, '$.profile') IN (SELECT value FROM json_each(?))
              AND projectId IN (SELECT value FROM json_each(?))) ORDER BY rowid`,
        )
        .all(...[steps, known, projects].map((ids) => JSON.stringify(ids))),
    publications: () =>
      theirs.prepare("SELECT * FROM publications ORDER BY rowid").all(),
  };
  for (const table of Object.keys(proofs) as Proofs[])
    for (const row of lacks(table) ? [] : wanted[table]()) {
      if (proofOf(db, table, z.string().parse(row.requestId))) continue;
      proofs[table].parse(recordOf(row));
      insert(db, table, row);
    }
  const unknown: Run[] = [];
  for (const value of tried ? [] : runs) {
    const since = findRun(value.id);
    if (since) {
      db.prepare(
        "UPDATE workflowRuns SET record=json_set(?, '$.next', json_extract(record, '$.next')) WHERE id=?",
      ).run(JSON.stringify(since), value.id);
      takeMoves(db, theirs, value.id);
    }
    // It does not continue this copy, as an empty one that Ducky just made.
    else unknown.push(value);
  }
  for (const { id, request, state } of plans) {
    const started = !!proofOf(db, "assignments", firstOf(request).requestId);
    const since = started && request.workflow && findRun(id);
    if (
      since &&
      db
        .prepare(
          "INSERT INTO workflowRuns (id, record) SELECT id, json_set(?, '$.next', json_extract(record, '$.request.workflow')) FROM plans WHERE id=? ON CONFLICT DO NOTHING",
        )
        .run(JSON.stringify(since), id).changes
    )
      takeMoves(db, theirs, id);
    if (tried) continue;
    const known = find("plans", id);
    if (known) {
      if (state.kind !== "unconfirmed") {
        const since = plan
          .pick({ state: true, afterOthers: true })
          .parse(known);
        setState(db, id, since.state);
        // The owner can have answered since the copy.
        if (since.afterOthers)
          db.prepare(
            "UPDATE plans SET record=json_set(record, '$.afterOthers', json('true')) WHERE id=?",
          ).run(id);
      }
    } else if (!started && state.kind === "waiting")
      setState(db, id, {
        kind: "stopped",
        reason:
          "Ducky was restored from a copy. The database that it replaced did not have this plan any more, so it does not start by itself.",
      });
  }
  // Their approved steps came with the plan, so the whole run is theirs.
  for (const { requestId, workflow } of launches) {
    const since =
      workflow &&
      proofOf(db, "assignments", requestId) &&
      find("workflowRuns", requestId);
    if (
      since &&
      db
        .prepare("INSERT INTO workflowRuns VALUES (?,?) ON CONFLICT DO NOTHING")
        .run(requestId, JSON.stringify(run.parse(since))).changes
    )
      takeMoves(db, theirs, requestId);
  }
  takeLocal(db, theirs);
  if (tried) return;
  // The owner may have turned a workflow off to stop its messages.
  if (has(db, "workflows"))
    for (const { sourceId } of theirs
      .prepare(
        "SELECT sourceId FROM workflows WHERE json_extract(record, '$.on') = 0",
      )
      .all())
      db.prepare(
        "UPDATE workflows SET record=json_set(record, '$.on', json('false')) WHERE sourceId=?",
      ).run(sourceId);
  if (unknown.length || lost) {
    holdRuns(db, unknown);
    pause(db);
  } else if (has(db, "plansPaused")) {
    const paused = !!theirs.prepare("SELECT 1 FROM plansPaused").get();
    const why =
      has(theirs, "plansPauseReason") &&
      theirs.prepare("SELECT reason FROM plansPauseReason").get();
    setPaused(db, paused, why ? z.string().parse(why.reason) : undefined);
  }
}

// An older copy does not know what started since. The database that it replaces does.
// With `tried`, that one was live only while a release failed to start on it, so
// nothing else of it counts.
export function settleStarts(copy: string, replaced: string, tried: boolean) {
  const db = new DatabaseSync(copy);
  const attempts = [
    () => {
      // Unlike a read-only one, it recovers an unfinished write. It creates no file.
      const file = new URL("?mode=rw", pathToFileURL(replaced));
      const theirs = new DatabaseSync(file, { timeout: 5000 });
      try {
        compare(db, theirs, tried);
        holdAnswers(db, theirs);
      } finally {
        theirs.close();
      }
    },
    () => {
      hold(db);
      holdAnswers(db);
    },
    // Even the copy is not clear.
    () => {
      pause(db);
      settleRights(db);
    },
  ];
  try {
    for (const attempt of attempts) {
      db.exec("BEGIN IMMEDIATE");
      try {
        attempt();
        db.exec("COMMIT");
        return;
      } catch (error) {
        db.exec("ROLLBACK");
        if (attempt === attempts.at(-1)) throw error;
      }
    }
  } finally {
    db.close();
  }
}
