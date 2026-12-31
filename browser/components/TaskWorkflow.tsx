import { onRun } from "../lib/clicking.ts";
import { ActButton, Reason } from "./ui.tsx";
import { DoneButton } from "./FinishedWork.tsx";
import { Check, CirclePause, CircleX, Play, Square, X } from "lucide-react";
import { type ComponentProps } from "react";
import { recommendationOf } from "../../shared/asking.ts";
import { lastCheck, toTryOf } from "../../shared/final.ts";
import { pausedNote } from "../../shared/plans.ts";
import { progressOf } from "../../shared/progress.ts";
import { reportLabel } from "../../shared/reports.ts";
import { conflictLimit } from "../../shared/schema/launch.ts";
import {
  author,
  type ShownRun,
  type StepId,
} from "../../shared/schema/workflows.ts";
import { conflictsNote } from "../../shared/workflows-conflicts.ts";
import {
  agentsOf,
  canResume,
  canReview,
  canStop,
  needsLook,
  finalAnswer,
  startsNext,
} from "../../shared/workflows-runs.ts";
import { opensItself } from "../../shared/workflows-steps.ts";
import {
  runLabel,
  stepNames,
  uncorrected,
} from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { pageHash } from "../lib/navigation.ts";
import { stepOf } from "../lib/stage-path.ts";
import { type Entry, offIn } from "../lib/work.ts";
import { resumeOf, useWorkflowChange } from "../lib/workflows.ts";
import { DesignSteps } from "./DesignSteps.tsx";
import { LimitLink } from "./Limits.tsx";
import { MergeButton } from "./Merge.tsx";
import { GoesOn } from "./Quotas.tsx";
import { reportTone } from "./Reports.tsx";
import { needsYou, StepBot, StepRow, states } from "./Steps.tsx";
import { NotShared, worktreeName } from "./WorktreeName.tsx";

// Several reviewers work at once, so each one has its own state.
const reviews = {
  waiting: { ...states.next, label: "Waiting to start" },
  working: { ...states.now, label: "Working" },
  done: { ...states.done, label: "Finished" },
  failed: { icon: CircleX, tone: "failed", label: "Failed" },
  unsure: { icon: CirclePause, tone: "waiting", label: "Check its agent" },
};

function stateOf(run: ShownRun, step: ShownRun["steps"][number]) {
  const { state } = run;
  const became = stepOf(run, step);
  // A check of the tests says its number, or that it could not check them, also after the
  // other steps.
  const report = run.reports?.find((r) => r.id === step.requestId);
  if (report?.tests && (became === "done" || became === "review-done"))
    return {
      ...reviews.done,
      ...{ tone: reportTone(report), label: reportLabel(report) },
    };
  switch (became) {
    case "asks":
      return { ...states.stopped, label: "Asks you" };
    case "review-working":
      return reviews.working;
    case "review-done":
      return reviews.done;
    case "review-failed":
      return reviews.failed;
    case "review-unsure":
      return reviews.unsure;
    case "review-waiting": {
      const { waiting } = reviews;
      const queue = state.kind === "waiting" ? state.queue : undefined;
      return queue?.tool
        ? { ...waiting, label: "Waiting for the tool" }
        : queue?.account
          ? { ...waiting, label: "Waiting for the account" }
          : ["mac", "project"].includes(queue?.by ?? "")
            ? { ...waiting, label: "Waiting for room" }
            : waiting;
    }
  }
  // A review in Ducky waits for the owner at this step.
  if (run.local && became === "now" && state.kind === "waiting" && state.you)
    return needsYou;
  return state.kind === "stopped" && became === "next"
    ? { ...states.next, label: "Not started" }
    : states[became];
}

// What the owner can still do without the workflow.
const byHand: Record<StepId, string> = {
  code: "You can start another agent on this task.",
  commit: "You can still choose Open PR on its agent.",
  update:
    "Its work contains code that is not merged yet, so Ducky does not send it.",
  open: "You can still choose Open PR on its agent.",
  review:
    "You can still choose Review PR on its pull request, or send the findings that are already there.",
  fix: "You can still send the findings, or choose Address feedback on its pull request.",
  final: "You can still look at its pull request, and merge it yourself.",
  conflicts: "You can still choose Fix conflicts on its pull request.",
};

// Without a pull request, the owner can only open it. The findings stay on the task.
const byHandHere =
  "You can still choose Open PR on its agent. The findings stay in Review comments.";

// Nor is there one to open, if the work stays on this Mac.
const byHandAlone = (step: StepId) =>
  step === "code"
    ? byHand.code
    : `The work stays in its worktree.${step === "review" || step === "fix" ? " The findings stay in Review comments." : ""} You can go on with its agent, or choose Done.`;

export function byHandOn({ lessons, local, pull, repair, state }: ShownRun) {
  if (state.kind !== "stopped") return;
  const { step } = state;
  if (repair && step === "code")
    return "You can start another repair on the page of its project.";
  if (lessons && step === "code")
    return "You can show the proposals again in the Workflow tab of its project.";
  if (local?.stays) return local.done ? undefined : byHandAlone(step);
  if (local && (step === "review" || step === "fix"))
    return pull ? "You can still look at its pull request." : byHandHere;
  return byHand[step];
}

// How the corrections go while a reviewer still works. Undefined at any other time.
function correcting(run: ShownRun, step: ShownRun["steps"][number]) {
  const { local, state } = run;
  return step.id === "fix" &&
    state.kind === "waiting" &&
    state.step === "review" &&
    local?.correcting
    ? { count: local.correcting, queued: local.queued }
    : undefined;
}

// Where a reviewer works, once it started.
function Place({
  requestId,
  inDucky,
}: {
  requestId?: string;
  inDucky: boolean;
}) {
  const { data } = useDucky();
  const launch = data.assignments?.find((a) => a.requestId === requestId);
  if (!launch) return null;
  return (
    <>
      <small>{worktreeName(!!launch.worktreeId, inDucky)}</small>
      {launch.apart && <NotShared reason={launch.apart} inDucky={inDucky} />}
    </>
  );
}

// When a bot solves the conflicts, and how many times it already did. It is not a
// step, because it can happen at any time.
function Solver({ run }: { run: ShownRun }) {
  const { conflicts, dismissed, state } = run;
  if (!conflicts) return null;
  const here = "step" in state && state.step === "conflicts";
  const times = conflicts.requestIds.length;
  const { icon: Icon, tone } = here
    ? states[state.kind === "stopped" ? "stopped" : "now"]
    : states.next;
  return (
    <>
      <h4 className="any-time">If it gets conflicts</h4>
      <ul aria-label="If it gets conflicts">
        <li>
          <Icon className={tone} aria-hidden />
          <span>
            <b>{stepNames.conflicts}</b>
            <small>
              <StepBot by={conflicts.by} use="conflict-fixer" />
            </small>
            <small>
              {times
                ? `Started ${times} of at most ${conflictLimit} times`
                : `Not started yet, at most ${conflictLimit} times`}
            </small>
          </span>
          <span className={tone}>
            {here
              ? state.kind === "stopped"
                ? states.stopped.label
                : states.now.label
              : dismissed || state.kind === "stopped"
                ? "Off"
                : "Watching"}
          </span>
        </li>
      </ul>
    </>
  );
}

// Resumes a workflow, or asks first when a step may run twice.
export function ResumeButton({
  run,
  source,
  change: { act, off: busy },
  ...button
}: {
  run: ShownRun;
  // The panel to return to.
  source?: Entry;
  change: ReturnType<typeof useWorkflowChange>;
} & Pick<ComponentProps<"button">, "aria-label" | "className">) {
  const { data, show } = useDucky();
  const off = offIn(run.projectId, data);
  return (
    <ActButton
      {...button}
      disabled={!!off}
      off={busy}
      title={off ?? busy}
      onClick={() =>
        run.unsure?.length
          ? show({ kind: "resume", run, source })
          : act(resumeOf(run))
      }
    >
      <Play />
      Resume
    </ActButton>
  );
}

// What a workflow does not do any more once the owner stops it.
function stopNote({ conflicts, local, state, steps }: ShownRun) {
  const final = steps.some((s) => s.id === "final");
  if (state.kind !== "ready")
    return `No other step starts${final && !local?.stays ? ", and Ducky does not merge it" : ""}. An agent that is working goes on.`;
  const rest = [
    ...(conflicts ? ["no bot fixes its conflicts any more"] : []),
    ...(final ? ["no other final check starts"] : []),
    ...(local?.stays ? ["Ducky does not see its merge any more"] : []),
  ];
  return `Then ${rest.join(", and ")}.`;
}

type Change = ReturnType<typeof useWorkflowChange>;

// Ends the workflow, or takes it out of what needs the owner.
export function EndRun({ run, change }: { run: ShownRun; change: Change }) {
  const { act, off } = change;
  const { done, stays } = run.local ?? {};
  const watched = [
    ...(stays ? ["its merge"] : []),
    ...(run.conflicts ? ["conflicts"] : []),
    ...(run.steps.some((s) => s.id === "final") ? ["new commits"] : []),
  ];
  return (
    <>
      {/* The card has it once the work is finished. */}
      {stays && !done && run.state.kind !== "ready" && (
        <div>
          <DoneButton run={run} change={change} />
          <small>
            You have what you need, or you do not want it any more. No other
            step starts.
          </small>
        </div>
      )}
      {canStop(run) && (
        <div>
          <ActButton
            className="secondary"
            off={off}
            onClick={() => act({ type: "stop", id: run.id })}
          >
            <Square />
            Stop the workflow
          </ActButton>
          <small>{stopNote(run)}</small>
        </div>
      )}
      {needsLook(run) && (
        <div>
          <ActButton
            className="secondary"
            off={off}
            onClick={() => act({ type: "dismiss", id: run.id })}
          >
            <X />
            Dismiss
          </ActButton>
          <small>
            It leaves Needs you.
            {canStop(run) &&
              ` Ducky still watches for ${watched.join(" and ")}.`}
          </small>
        </div>
      )}
      {(canStop(run) || needsLook(run)) && <Reason>{off}</Reason>}
    </>
  );
}

// The pull request to merge before its own, and what went wrong between the two.
function StackNotes({ run: { pull, stack, updates } }: { run: ShownRun }) {
  const { pulls } = useDucky();
  if (!stack) return null;
  const url = pull?.url.toLowerCase();
  const pr = pulls.find((p) => p.url.toLowerCase() === url);
  return (
    <>
      {!updates?.done && (
        <p>
          Its pull request {pull ? "is" : "opens"} on top of{" "}
          <a href={stack.url} target="_blank" rel="noreferrer">
            #{stack.number}
          </a>
          {stack.behind && ", and does not have its last commits yet"}.
        </p>
      )}
      {!updates?.done && stack.unlinked && (
        <p className="waiting">{stack.unlinked}</p>
      )}
      {stack.approvalLost && pr?.approved === false && (
        <p className="waiting">An update removed its approval.</p>
      )}
    </>
  );
}

// Why a workflow that goes on is held back now.
export function RunNotes({ run }: { run: ShownRun }) {
  const { data } = useDucky();
  const { state } = run;
  const { detail } = runLabel(run);
  const paused =
    !!data.plans?.paused && (detail === pausedNote || !!startsNext(run));
  const conflicts = conflictsNote(run, data);
  const queue = state.kind === "waiting" ? state.queue : undefined;
  return (
    <>
      <StackNotes run={run} />
      {paused && (
        <p className="waiting">
          Planned starts are paused in <a href={pageHash("Agents")}>Agents</a>,
          so the next step does not start by itself.
        </p>
      )}
      {queue && (
        <p className="empty:hidden">
          <GoesOn queue={queue} />{" "}
          <LimitLink queue={queue} projectId={run.projectId} />
        </p>
      )}
      {conflicts && (
        <p className={conflicts.you ? "waiting" : undefined}>
          {conflicts.text}
        </p>
      )}
    </>
  );
}

// Every step of a workflow, who does it and where it is.
export function RunSteps({ run, change }: { run: ShownRun; change: Change }) {
  const { data } = useDucky();
  const { local } = run;
  const off = offIn(run.projectId, data);
  const design = data.designs?.find((d) => d.builder.requestId === run.id);
  const nameOf = (id?: string) => data.bots?.find((b) => b.id === id)?.name;
  const asksYou = (step: ShownRun["steps"][number]) => {
    const ids = agentsOf({ steps: [step] }, data.assignments);
    return data.agents.some(
      (a) => ids.has(a.id) && progressOf(a).kind === "needs-you",
    );
  };
  // Its message can still wait, or its agent ended without an answer.
  const lookOf = (step: ShownRun["steps"][number]) => {
    const look = stateOf(run, step);
    if (!correcting(run, step)) return look;
    if (!data.assignments?.some((a) => a.requestId === step.requestId))
      return reviews.waiting;
    const ids = agentsOf({ steps: [step] }, data.assignments);
    return data.agents.some(
      (a) => ids.has(a.id) && progressOf(a).kind === "working",
    )
      ? look
      : { ...look, tone: "waiting", label: "No answer yet" };
  };
  return (
    <div className="run-steps">
      {run.choosing && (
        <p>
          {run.choosing.failed ?? "The Chief of Staff chooses the reviewers."}
        </p>
      )}
      <ol>
        {design && <DesignSteps design={design} />}
        {run.undesigned && (
          <StepRow
            look={{ ...states.skipped, label: "Left out" }}
            title="Without a design"
          >
            <small>{run.undesigned}</small>
          </StepRow>
        )}
        {run.steps.map((step) => {
          const { id, by, left, reason, requestId, review, use } = step;
          const nothing = id === "fix" ? uncorrected(run) : undefined;
          const fixing = correcting(run, step);
          const look = asksYou(step)
            ? needsYou
            : {
                ...(nothing ? states.skipped : lookOf(step)),
                ...(nothing && { label: nothing.label }),
              };
          return (
            <StepRow key={requestId ?? id} look={look} title={stepNames[id]}>
              <small>
                {/* The agent of a repair or of the rules opens it. */}
                <StepBot
                  by={opensItself(run) && id === "open" ? author : by}
                  use={use}
                />
              </small>
              {review && <Place requestId={requestId} inDucky={!!local} />}
              {nothing && <small>{nothing.detail}</small>}
              {fixing && (
                <small>
                  Corrects {fixing.count}{" "}
                  {fixing.count === 1 ? "finding" : "findings"}
                </small>
              )}
              {!!fixing?.queued && (
                <small>
                  {fixing.queued === 1
                    ? "1 more finding waits"
                    : `${fixing.queued} more findings wait`}{" "}
                  until its turn ends
                </small>
              )}
              {reason && <small>{left ? reason : `Skipped: ${reason}`}</small>}
              {reason && requestId && canReview(run) && (
                <ActButton
                  className="secondary"
                  aria-label={"Start it anyway: " + (nameOf(by) ?? "reviewer")}
                  disabled={!!off}
                  off={change.off}
                  title={off ?? change.off}
                  onClick={() =>
                    change.act({ type: "review", id: run.id, requestId })
                  }
                >
                  <Play />
                  Start it anyway
                </ActButton>
              )}
              {id === "final" && run.byYou && (
                <small>You merge this one yourself.</small>
              )}
            </StepRow>
          );
        })}
      </ol>
      <Solver run={run} />
    </div>
  );
}

// For a list, where the workflow is one line.
export function RunActions({ run }: { run: ShownRun }) {
  const { pulls } = useDucky();
  const change = useWorkflowChange({ on: onRun(run) });
  if (toTryOf(run))
    return (
      <div className="run-actions">
        <ActButton
          className="secondary"
          aria-label={"Mark as done: " + run.title}
          off={change.off}
          onClick={() =>
            change.act({
              ...{ type: "tried", id: run.id },
              check: lastCheck(run)!.requestId,
            })
          }
        >
          <Check />
          Mark as done
        </ActButton>
      </div>
    );
  if (!needsLook(run)) return null;
  const url = finalAnswer(run) && run.pull?.url.toLowerCase();
  const pr = url && pulls.find((p) => p.url.toLowerCase() === url);
  return (
    <div className="run-actions">
      {run.local?.stays && (
        <DoneButton run={run} change={change} label={"Done: " + run.title} />
      )}
      {pr && (
        <MergeButton pr={pr} main={recommendationOf(run)?.do === "merge"} />
      )}
      {canResume(run) && (
        <ResumeButton
          className="secondary"
          aria-label={"Resume " + run.title}
          run={run}
          change={change}
        />
      )}
      <ActButton
        className="secondary"
        aria-label={"Dismiss " + run.title}
        {...{ off: change.off, title: change.off }}
        onClick={() => change.act({ type: "dismiss", id: run.id })}
      >
        <X />
        Dismiss
      </ActButton>
    </div>
  );
}
