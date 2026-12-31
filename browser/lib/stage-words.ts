import { endOf } from "./task-ends.ts";
import { unknownBlocks } from "../../shared/tasks.ts";
import { agentProblem, toolProblem } from "./computers.ts";
import { askingBlock } from "../../shared/blocked.ts";
import { describeCompletion } from "../../shared/completions.ts";
import { designLabel } from "../../shared/designs.ts";
import { checkState, lastCheck } from "../../shared/final.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { pausedNote } from "../../shared/plans.ts";
import {
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { below } from "../../shared/stacks.ts";
import { mergerOf } from "../../shared/workflows-deciders.ts";
import { runLabel } from "../../shared/workflows-words.ts";
import { askedByDesigner, askedText } from "./blocked.ts";
import { outsideOf, waitsBecause } from "./outside.ts";
import { planSummary } from "./planned.ts";
import { type Need, type Now } from "./stage-now.ts";
import { isLanded, type Subject } from "./stage-subject.ts";
import {
  asksPermission,
  byProgress,
  findingOf,
  fixOf,
  isApproved,
  permissionLabel,
  planStatus,
  stateLabel,
} from "./work.ts";

export type Words = {
  label: string;
  tone: string;
  text?: string;
  since?: string;
};

function pullWords(pr: PR, { overview, view }: Subject): Words {
  const at = { since: pr.updatedAt };
  if (fixOf(pr, overview)?.state === "fixing")
    return { label: "Fixing conflicts", tone: "running", ...at };
  if (findingOf(pr, overview)?.sent?.state === "working")
    return { label: "Fixing the findings", tone: "running", ...at };
  if (pr.draft) return { label: "Draft", tone: "idle", ...at };
  if (pr.ci === "pending")
    return { label: "CI is running", tone: "running", ...at };
  const text = mergeRefusal(pr, below(pr, view.prs)) ?? undefined;
  return { label: "Pull request open", tone: "blue", text, ...at };
}

// When Ducky last gave this work to an agent. Undefined for one that it did not start.
const startOf = ({ id }: Agent, { overview, taskId }: Subject) =>
  (overview.assignments ?? [])
    .filter((a) => a.agentId === id && a.taskId === taskId)
    .map((a) => a.createdAt)
    .sort()
    .at(-1);

function agentsWords(subject: Subject): Words {
  const { agents, missing } = subject;
  const working = agents.filter((a) => progressOf(a).kind === "working");
  if (working.length)
    return {
      label:
        working.length === 1
          ? "1 agent is working"
          : `${working.length} agents are working`,
      tone: "running",
      since: working
        .flatMap((a) => startOf(a, subject) ?? [])
        .sort()
        .at(0),
    };
  const [start] = missing.filter((a) =>
    ["pending", "uncertain"].includes(a.status),
  );
  if (start)
    return start.status === "pending"
      ? { label: "An agent is starting", tone: "running" }
      : {
          label: "An agent may have started",
          tone: "waiting",
          text: "Check its tool before you start another one.",
        };
  const [agent] = byProgress(agents).left;
  return {
    label: progressLabel(agent),
    tone: progressTone(agent),
    since: agent.updatedAt,
  };
}

export function runWords(run: ShownRun, { plans }: Snapshot): Words {
  const { createdAt, state } = run;
  const last = lastCheck(run);
  const { detail, label, tone } = runLabel(run);
  const asking = askingBlock(run);
  if (run.local?.done)
    return { label, tone, text: detail, since: run.local.done.at };
  if (isLanded(run)) {
    const event = last && checkState(last);
    return {
      ...(mergerOf(run)
        ? { label, tone, text: detail }
        : { label: "Merged", tone: "passed" }),
      since: event && "at" in event ? event.at : "at" in state ? state.at : "",
    };
  }
  return {
    ...{ label, tone },
    // The notes of the card say it, with the way to go on.
    text:
      plans?.paused && detail === pausedNote
        ? undefined
        : ((asking && askedText(asking)) ?? detail),
    since:
      "at" in state
        ? state.at
        : asking
          ? asking.block.at
          : state.kind === "waiting" && state.step === "code"
            ? createdAt
            : undefined,
  };
}

// A tool or a computer that does not answer, so the card has what Ducky knew before.
export function silenceOf(now: Now, { agents, overview }: Subject) {
  const { assignments } = overview;
  if (now.kind === "design") {
    const { designer, id, state } = now.design;
    const start = assignments?.find((a) => a.requestId === id);
    return state.kind === "working"
      ? toolProblem(designer.orchestrator, overview, start?.computer)
      : undefined;
  }
  const waiting =
    now.kind === "agent"
      ? [now.agent]
      : now.kind === "agents" ||
          (now.kind === "run" && now.run.state.kind === "waiting")
        ? byProgress(agents).left
        : [];
  return waiting.flatMap((a) => agentProblem(a, overview) ?? []).at(0);
}

export const completedBy = {
  ducky: "Ducky completed it, after the final check of its result.",
  you: "You completed it, after its result.",
  elsewhere: "It was completed on its own page.",
};

// What the card says first. The labels are the ones of the list.
export function wordsOf(now: Now, subject: Subject, need?: Need): Words {
  switch (now.kind) {
    case "design": {
      const { state } = now.design;
      const { detail, label, tone } = designLabel(now.design);
      const asking = askedByDesigner(now.design);
      return {
        ...{ label, tone, text: (asking && askedText(asking)) ?? detail },
        since: "at" in state ? state.at : asking?.block.at,
      };
    }
    case "result": {
      const { completion } = now;
      const { label, reason, tone } = describeCompletion(completion);
      const last = completion.events.at(-1);
      return {
        ...{ label, tone, since: last?.at },
        text: last?.kind === "completed" ? completedBy[last.by] : reason,
      };
    }
    case "run":
      return runWords(now.run, subject.overview);
    case "plan": {
      const { label } = planSummary(now.plan, subject.overview);
      const paused = !!subject.overview.plans?.paused;
      return { label, tone: planStatus(now.plan, paused).tone };
    }
    case "agent": {
      if (asksPermission(now.agent))
        return {
          ...{ label: permissionLabel, tone: "waiting" },
          since: now.agent.updatedAt,
        };
      const progress = progressOf(now.agent);
      return {
        label: progressLabel(now.agent),
        tone: progressTone(now.agent),
        text: "note" in progress ? progress.note : undefined,
        since: now.agent.updatedAt,
      };
    }
    case "pull": {
      const { pr } = now;
      return need
        ? {
            ...{ label: need.reason, tone: need.tone, since: pr.updatedAt },
            text: isApproved(pr)
              ? pr.ci
                ? "It is approved, CI passed and it has no conflict."
                : "It is approved and it has no conflict."
              : undefined,
          }
        : pullWords(pr, subject);
    }
    case "agents":
      return agentsWords(subject);
    case "unread":
      return { label: "Not known", tone: "waiting", text: now.reason };
    case "completed": {
      const last = subject.completion?.events.at(-1);
      return {
        ...{ label: "Completed", tone: "passed" },
        ...(last?.kind === "completed" && {
          text: completedBy[last.by],
          since: last.at,
        }),
      };
    }
    case "start":
      return now.state
        ? {
            label: stateLabel(now.state),
            tone: now.state.kind === "ready" ? "passed" : "waiting",
            text:
              now.state.kind === "ready"
                ? "No agent works on it and nothing blocks it."
                : now.state.kind === "text"
                  ? waitsBecause(
                      outsideOf(subject.task!, subject.overview) === "changed",
                    )
                  : undefined,
          }
        : {
            label: "Open",
            tone: "idle",
            text: endOf(subject.taskId, subject.overview)
              ? "Its work is over. Only your list still has it open."
              : subject.task?.relations
                ? "Ducky cannot tell if somebody already works on it."
                : ((subject.task && unknownBlocks(subject.task)) ??
                  "Ducky could not read which tasks block it."),
          };
  }
}
