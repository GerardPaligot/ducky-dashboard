// Tries the stories of a kind of workflow. Two situations with the same key are one.
import {
  blockState,
  openBlock,
  timesAnswered,
  wasAnswered,
  wasRestarted,
  answerLimit,
} from "../shared/blocked.ts";
import {
  askOf,
  checkLimit,
  checksInRow,
  checkState,
  lastCheck,
  restartedCheck,
  reviewAsks,
  sendBacks,
  timesAsked,
  timesSent,
  toTryOf,
} from "../shared/final.ts";
import {
  leftBy,
  leftOut,
  newFiles,
  openChoice,
} from "../shared/reviewer-choice.ts";
import { wentLate } from "../shared/later.ts";
import { type Queue } from "../shared/schema/limits.ts";
import { within } from "./forever-git.fixture.ts";
import {
  begin,
  changedFiles,
  check,
  createEngine,
  load,
  now,
  pass,
  type Row,
  type World,
} from "./forever.fixture.ts";
import { stateOf } from "./forever-late.fixture.ts";
import { minute, type Kind } from "./forever-team.fixture.ts";
import { eventsOf } from "./forever-events.fixture.ts";
import { explore, type Limits } from "./forever-explore.fixture.ts";
import { isOpen, isTold, isWorking, jobOf } from "./forever-jobs.fixture.ts";

// How many there are says nothing, only which ones.
const each = <T>(list: T[]) => [
  ...new Set(list.map((one) => JSON.stringify(one)).sort()),
];

const cut = (count: number, limit: number) => Math.min(count, limit);

const placeOfQueue = ({ by, computer }: Queue) =>
  by ?? (computer ? "computer" : "place");

// Only whether the last question knows every file and is about this commit says what follows.
function choiceOf(
  { head, launches, now, run }: World,
  idOf: (id: string | undefined) => number | undefined,
) {
  const last = run.choices?.at(-1);
  // The minutes count until the question is sent.
  const since =
    openChoice(run)?.since && !launches.some((l) => l.requestId === last!.id)
      ? cut(Math.floor((now - Date.parse(last!.since!)) / minute), 5)
      : undefined;
  return {
    since,
    last: last && {
      ...{ open: openChoice(run) && idOf(last.id), failed: !!last.failed },
      about: last.about.map(idOf),
      here: last.commit === head,
    },
    left: Object.keys(leftBy(run)).map(idOf).sort(),
    out: [...leftOut(run)].map(([id, reason]) => [idOf(id), !!reason]),
    kept: run.kept?.map(idOf),
    fresh: newFiles(run, changedFiles()),
    skipped: run.skipped?.commit === head,
  };
}

// What tells this situation from another one.
export function keyOf(world = now()) {
  const { agents, findings, launches, main, pull, run, threads } = world;
  const { blocks = [], next, state } = run;
  // Nothing follows, but for what the owner can still try.
  if (run.dismissed) return JSON.stringify(["over", !!toTryOf(run)]);
  // The author is always the first one, because its work can come back to it.
  const ids = ["agent-" + run.id];
  const idOf = (id: string | undefined) => {
    if (id === undefined) return;
    if (!ids.includes(id)) ids.push(id);
    return ids.indexOf(id);
  };
  for (const { requestId } of next.review ?? []) idOf(requestId);
  const last = lastCheck(run);
  const checked = last && checkState(last);
  const open = openBlock(run);
  const lastReview = launches.findLast((l) =>
    next.review?.some((r) => r.requestId === l.requestId),
  );
  const conflicts = launches.filter((l) =>
    next.conflicts?.requestIds.includes(l.requestId),
  );
  const fix = conflicts.at(-1);
  const names = new Map<string, number>();
  const commitOf = (commit: string | undefined) => {
    if (commit === undefined) return;
    if (!names.has(commit)) names.set(commit, names.size);
    return names.get(commit);
  };
  const head = within(world.commits, world.head);
  const rowOf = (row: Row) => {
    const { asks, completed, id, status } = row;
    const job = jobOf(run, row.job);
    return {
      ...{ agent: idOf(id), job, id: idOf(row.job) },
      ...{ status, completed, asks: !!asks },
    };
  };
  const isPast = (of: string) =>
    of === "review"
      ? !!next.review?.every((r) => run.reviews?.[r.requestId]?.end === "done")
      : of === "open"
        ? !!pull
        : ["code", "commit"].includes(of) && (!!pull || !!run.local?.commit);
  const steps = [...new Set(blocks.map((b) => b.step))]
    .filter((of) => !isPast(of))
    .sort();
  // The reviewers can start in any order.
  const placeOf = ({ job }: Row) =>
    next.review?.findIndex((r) => r.requestId === job) ?? -1;
  const step = open?.block.step;
  return JSON.stringify({
    state: {
      kind: state.kind,
      ...("step" in state && { step: state.step }),
      ...(state.kind === "waiting" && {
        ...{ you: state.you, ci: state.ci, project: state.project },
        ...{
          away: !!state.away,
          queue: state.queue && placeOfQueue(state.queue),
        },
        head: !!state.head,
      }),
      ...(state.kind === "stopped" && { closed: state.closed }),
    },
    waits: run.waits?.for,
    done: run.done,
    reviews: next.review?.map((r) => [
      idOf(r.requestId),
      run.reviews?.[r.requestId]?.end,
      !!run.skipped?.reasons[r.requestId],
      !!run.late?.includes(r.requestId),
      // Whether it holds the folder of the author.
      !!launches.find((l) => l.requestId === r.requestId)?.worktreeId,
    ]),
    result: run.result && {
      ...{ fixed: run.result.fixed, solved: run.result.solved },
      ...{ open: run.result.open && 1, toRead: run.result.toRead?.length },
    },
    improved: run.improved?.at(-1) && {
      ...{ resumed: run.improved.at(-1)!.resumed },
      done: run.improved.at(-1)!.done,
    },
    ...{
      again: run.again,
      resumed: (next.conflicts || next.local) && !!run.resumed,
      seen: run.seen,
    },
    settled: cut(run.settled ?? 0, conflicts.length) === conflicts.length,
    early: run.early && {
      // Whether it has a commit of its own.
      grown: world.head !== run.early.start,
      ...{ below: world.earlier, clash: world.clash, end: !!run.early.end },
      last: run.early.sends?.at(-1)?.by,
      conflicts: !!run.early.conflicts,
    },
    local: run.local && {
      sent: idOf(run.local.sends?.at(-1)?.requestId),
      failed: !!run.local.sends?.at(-1)?.failed,
      ...{ anyway: !!run.local.anyway, accepted: !!run.local.accepted },
      ...{ end: !!run.local.end, done: run.local.done?.by },
    },
    // Then nobody fixes the findings, whatever came after.
    lost:
      !!next.local &&
      agents.some((a) => a.id === ids[0] && a.status === "failed"),
    choice: next.review && run.chooses && choiceOf(world, idOf),
    talks: launches.some((l) => l.profile === "task-lead"),
    counts: {
      checks: cut(checksInRow(run), checkLimit),
      sent: cut(timesSent(run), sendBacks),
      asked: cut(timesAsked(run), reviewAsks),
      // What the next block of each step that can still have one counts.
      blocked: steps.map((of) => [
        ...[of, cut(timesAnswered(run, of, !!next.local), answerLimit)],
        agents.flatMap(({ id, job }) =>
          (id === "agent-" + run.id ||
            id === open?.block.agentId ||
            isOpen(run, job)) &&
          wasRestarted(run, of, id)
            ? idOf(id)!
            : [],
        ),
      ]),
      // Whose next block at the final check goes to the owner, and why.
      mine: each(
        blocks.flatMap((b) =>
          b.commit === last?.head && wasAnswered(run, b)
            ? [[idOf(b.agentId), b.why]]
            : [],
        ),
      ),
      // Only the check that runs now asks for it.
      again: checked?.kind === "checking" && restartedCheck(run),
      conflicts: conflicts.length,
    },
    check: checked && {
      ...{ id: idOf(last.requestId), kind: checked.kind },
      ...{ toTry: !!last.answer?.toTry, later: stateOf(last.later) },
      unsent: checked.kind === "outdated" && checked.unsent,
      ...((checked.kind === "back" ||
        (checked.kind === "sent" && checked.text === undefined)) && {
        asks: !!askOf(last),
        newCommit: last.answer?.newCommit,
      }),
      ...(checked.kind === "sent" && {
        ...{
          to: checked.to,
          ...{ text: checked.text, late: checked.late },
          sent: idOf(checked.requestId),
        },
      }),
    },
    // Its one time is used, so only the owner merges it.
    late: wentLate(run, { ofWork: () => undefined }, () => false),
    byYou: next.final?.byYou,
    block: open && {
      ...{ step, kind: blockState(open.block).kind, id: idOf(open.block.id) },
      ...{ failed: open.block.failed, asked: !!open.block.asked },
      later: stateOf(open.block.later),
      last: open.block.events.at(-1)?.kind,
      agent: idOf(open.block.agentId),
      by:
        open.state.kind === "sent"
          ? [open.state.by, idOf(open.state.requestId)]
          : undefined,
    },
    agents: agents
      .filter(
        (a) => isWorking(a) || (isOpen(run, a.job) && !isTold(run, a.job)),
      )
      .sort((a, b) => placeOf(a) - placeOf(b))
      .map(rowOf),
    pull: pull && [pull.state, pull.ci, pull.conflicts],
    improvements: world.improvements.length > 0,
    threads: each(threads.map((t) => [t.resolved, t.answered])),
    findings: each(
      findings.map((f) => [
        ...[f.answer?.kind, f.toRead, !!f.askedAt, f.secret, !!f.replacedAt],
        !!run.local?.sends?.at(-1)?.findings.includes(f.id),
        !!run.local?.sends?.some((s) => s.findings.includes(f.id)),
      ]),
    ),
    commits: {
      head: commitOf(world.head),
      main: commitOf(main),
      joined: run.early && head.has(main),
      // Then it has nothing to send.
      landed:
        !pull &&
        !!run.local?.commit &&
        within(world.commits, main).has(world.head),
      reviewed:
        run.result && !world.kind.improves
          ? undefined
          : commitOf(lastReview?.revision),
      checked: commitOf(last?.head),
      fix: commitOf(fix?.revision),
      base: fix?.baseRevision && fix.baseRevision === main,
      local: commitOf(run.local?.commit),
    },
  });
}

export const rules = {
  ...{ now, load, check, keyOf, eventsOf },
  restart() {
    const engine = createEngine();
    return () => check(engine);
  },
  // The Chief of Staff has 5 minutes to read the task and to choose. While it works, hardly
  // any time passes, so that it can answer in time. Each outage takes longer than that.
  pass: (minutes: number) => {
    const { agents, run } = now();
    const chooses =
      !!openChoice(run) && agents.some((a) => a.talk && isWorking(a));
    pass(chooses ? 1 / 60 : minutes);
  },
  startsOf: ({ launches, merges, publications }: World) =>
    launches.length + merges.length + publications.length,
  endOf: ({ pull, run }: World) =>
    run.dismissed &&
    [
      (run.state as { reason?: string }).reason,
      pull?.state,
      run.checks?.at(-1)?.events.at(-1)?.kind,
    ].join(),
};

export async function search(kind: Kind, limits?: Limits) {
  begin(kind);
  return { kind, ...(await explore(rules, limits)) };
}

export type Search = Awaited<ReturnType<typeof search>>;
