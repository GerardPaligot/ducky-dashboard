import { isBeingFixed } from "../shared/findings.ts";
import { agentOf, endOf, hasRested, launchesOn } from "../shared/launches.ts";
import { conflictLimit, type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { restoredReason } from "../shared/workflows-words.ts";
import { authorWorks, undecided } from "./final.ts";
import { hiddenIn } from "./linked.ts";
import { toolErrors } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Stores } from "./storage/index.ts";
import {
  blockedAt,
  noCode,
  pending,
  still,
  stop,
  wait,
  withoutProject,
} from "./turns.ts";
import {
  type Decision,
  type Facts,
  type Fix,
  type Next,
  type Pull,
  type Turn,
} from "./workflows-types.ts";

// Whether the latest fix of conflicts goes on, or failed. Undefined once it is over.
export function fixing(
  run: Run,
  { head, base }: Fix,
  turn: Turn,
  pull: Pull,
): Next | undefined {
  const step = "conflicts";
  const pushed = pull.head !== head;
  // What it pushed says more than how it ended. After the owner resumed the workflow,
  // somebody else can have solved them.
  const past =
    turn.kind === "unsure" ||
    (turn.kind === "lost" &&
      (turn.gone ||
        (!!run.resumed &&
          !turn.hidden &&
          (pushed || pull.conflicts === false))));
  const held = !past && pending(run, step, turn);
  if (held) return held;
  const rested = !("rested" in turn) || turn.rested;
  if (pull.conflicts === false && (pushed || rested)) return;
  if (!rested) return wait(step);
  if (pull.conflicts === undefined) return still(run, step, undecided);
  if (!pushed)
    return blockedAt(
      step,
      turn,
      stop(
        step,
        "The conflicts are still there, and the agent pushed nothing. Read its answer.",
      ),
    );
  if (!pull.base) return still(run, step, noCode);
  if (pull.base === base)
    return blockedAt(
      step,
      turn,
      stop(step, "The conflicts are still there after the fix."),
    );
}

// What the conflicts of a pull request change, when its review can start or when its
// task is ready. Undefined when there is nothing to solve.
export function solve(
  run: Run,
  { byHand, fixes = [], turns }: Facts,
  pull: Pull,
): Decision | undefined {
  const step = "conflicts";
  const ready = run.state.kind === "ready";
  if (pull.draft || pull.intoDefault === false || pull.conflicts === false)
    return;
  if (pull.conflicts === undefined)
    return ready
      ? { kind: "same" }
      : wait("step" in run.state ? run.state.step : step, undecided);
  if (byHand === "working")
    return ready
      ? { kind: "same" }
      : wait(step, "The agent that you asked to fix them is working.");
  const { code } = turns;
  // Either of them may still work on the branch.
  const hidden =
    typeof byHand === "object"
      ? byHand
      : code.kind === "lost" && !code.gone
        ? code.hidden
        : undefined;
  if (hidden)
    return ready
      ? { kind: "same" }
      : withoutProject(run, step, hidden.kind, hidden.reason);
  if (byHand)
    return stop(
      step,
      "The conflicts are still there after the fix that you started.",
    );
  if (!pull.base) return wait(step, noCode);
  if (fixes.some((f) => f.head === pull.head && f.base === pull.base))
    return stop(step, "Ducky already tried to solve these conflicts.");
  const { length } = run.next.conflicts!.requestIds;
  if (fixes.length >= length)
    return stop(
      step,
      length < conflictLimit
        ? "Ducky was restored from a copy, so it cannot tell if it already asked for this fix."
        : `Ducky already started ${conflictLimit} fixes of conflicts for this pull request.`,
    );
  if (code.kind === "working") return wait(step, authorWorks(code));
  if (run.unsure?.includes(step)) return stop(step, restoredReason([step]));
  return { kind: "start", step, pull, findings: [] };
}

export function createConflicts(stores: Stores) {
  const { projects } = stores;

  // The launch of each fix of conflicts, in their order.
  const fixesOf = ({ next }: Run) =>
    (next.conflicts?.requestIds ?? []).flatMap(
      (id) => projects.assignment(id) ?? [],
    );

  // Whether an agent of the owner solves the conflicts, or tried it on this commit.
  function byHand(
    { url, number, head }: Pull,
    catalog: Catalog,
  ): Facts["byHand"] {
    const work = {
      agents: catalog.agents,
      assignments: projects.allAssignments(),
      projects: projects.list(),
      errors: toolErrors(catalog),
    };
    const launches = launchesOn(
      { url, number },
      ["conflict-fixer"],
      work,
    ).filter((a) => !a.workflow && a.status !== "failed");
    // Its agent is missing because its tool hides the project.
    for (const a of launches) {
      const hidden =
        !a.ended && !agentOf(a, work) && hiddenIn(projects, catalog, a);
      if (hidden) return hidden;
    }
    if (launches.some((a) => !hasRested(endOf(a, work), a.shown)))
      return "working";
    if (launches.some((a) => a.revision === head)) return "ended";
  }

  // The next approved fix.
  function nextFix(run: Run): ApprovedLaunch {
    const { requestIds, ...others } = run.next.conflicts!;
    return { ...others, requestId: requestIds[fixesOf(run).length] };
  }

  // Whether an agent works on the branch, whoever started it.
  const isMended = (pull: { number: number; url: string }, catalog: Catalog) =>
    isBeingFixed(pull, {
      ...{ agents: catalog.agents, errors: toolErrors(catalog) },
      ...{ projects: projects.list(), assignments: projects.allAssignments() },
    });
  return { byHand, fixesOf, isMended, nextFix };
}

export type Conflicts = ReturnType<typeof createConflicts>;
