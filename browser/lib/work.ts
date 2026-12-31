import { withFindings } from "./asked.ts";
import { toolOf } from "../../services/index.ts";
import { withEdit } from "../../shared/edits.ts";
import { prReasons, readyLabel } from "../../shared/attention.ts";
import {
  designLabel,
  isOpen,
  needsReview,
  speaksFor,
} from "../../shared/designs.ts";
import {
  askingBlock,
  inOneMessage,
  isOfOwner,
  placeOf,
  withChoice,
} from "../../shared/blocked.ts";
import {
  completionOf,
  describeCompletion,
  isOver as hasEnded,
} from "../../shared/completions.ts";
import { mergingOf, toTryOf } from "../../shared/final.ts";
import {
  healthItem,
  healthLabel,
  redOf,
  repairOf,
} from "../../shared/health.ts";
import { eligibleAgents, isLaunchBranch } from "../../shared/launch.ts";
import { lessonItem } from "../../shared/lessons.ts";
import {
  agentPR,
  assignedTaskIds,
  linksTask,
  onBranch,
  prAgents,
  pullsProblem,
  repositoryOf,
  taskIds,
  taskPRs,
} from "../../shared/links.ts";
import {
  needsOwner,
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Block, type BlockEvent } from "../../shared/schema/blocks.ts";
import { type CheckEvent } from "../../shared/schema/checks.ts";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type CompassHead } from "../../shared/schema/compass.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { compassItem } from "../../shared/compass.ts";
import { gardenItem } from "../../shared/garden.ts";
import { clickOn } from "./clicks.ts";
import { compassQueue } from "./compass.ts";
import { gardenQueue, type GardenHead } from "./garden.ts";
import { lessonQueue } from "./lessonsWork.ts";
import { toolQueue, type MissingTool } from "./missingTools.ts";
import { confirmLabel, outsideNeeds, waitsForText } from "./outside.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type ShownRoadmap } from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { isOver, needsOwner as stepNeedsOwner } from "../../shared/roadmaps.ts";
import {
  toolOff,
  usesTool,
  agentsOff,
  hasAgents,
} from "../../shared/services.ts";
import {
  inProject,
  shortName,
  hasEveryPull,
  isWritten,
} from "../../shared/tasks.ts";
import { handlesConflicts } from "../../shared/workflows-conflicts.ts";
import {
  agentsOf,
  endedQuietly,
  isWatching,
  lacksProject,
  needsLook,
  resumedState,
} from "../../shared/workflows-runs.ts";
import { runLabel, endedAs } from "../../shared/workflows-words.ts";
import { below } from "../../shared/stacks.ts";
import { askedByDesigner } from "./blocked.ts";
import { projectView } from "./held.ts";

// The open pull request of an agent: the one that names it, or one from its
// branch or from the branch that Ducky gave to one of its launches.
function pullOf(agent: Agent, assignments: Assignment[] = [], prs: PR[]) {
  const launched = assignments.filter((a) => a.agentId === agent.id);
  return (
    agentPR(agent, prs) ??
    prs.find(
      (p) =>
        onBranch(agent, p) ||
        (p.isCrossRepository === false &&
          launched.some((a) => isLaunchBranch(a.requestId, p.branch))),
    )
  );
}

// The agents that can get a message now: those of the task, or of the whole project
// without one.
export const reusableAgents = (
  data: Snapshot,
  projectId: string,
  taskId?: string,
) =>
  eligibleAgents(data, projectId).filter(
    (a) => !taskId || taskIds(a, data).includes(taskId),
  );

// The conversation of a task needs the owner only for a permission.
export const asksPermission = ({ status, talk }: Agent) =>
  !!talk && status === "waiting";

export const permissionLabel = "Waits for a permission";

// The agents that need the owner first, then those that work. The finished ones
// are apart.
export function byProgress(agents: Agent[]) {
  const rank = (agent: Agent) =>
    needsOwner(agent) || asksPermission(agent)
      ? 0
      : progressOf(agent).kind === "working"
        ? 1
        : 2;
  const finished = (agent: Agent) => progressOf(agent).kind === "finished";
  return {
    left: agents.filter((a) => !finished(a)).sort((a, b) => rank(a) - rank(b)),
    finished: agents.filter(finished),
  };
}

export type TaskState =
  | { kind: "ready" }
  // From outside, and the owner did not confirm its text.
  | { kind: "text" }
  | { kind: "blocked"; count: number };

// The tasks that an agent is working on, or may be. One that waits for an
// answer counts, and so does a launch that is not confirmed, a workflow that goes
// on, a design that nobody decided about or a step of a plan that runs. An agent that is done still counts while
// its pull request is open, in any of the views.
export function busyTasks(...views: Snapshot[]) {
  const hasPR = (agent: Agent, data: Snapshot) =>
    views.some(({ prs }) => !!pullOf(agent, data.assignments, prs));
  return new Set(
    views.flatMap((data) => [
      ...data.agents
        .filter(
          (a) =>
            a.status === "running" || a.status === "waiting" || hasPR(a, data),
        )
        .flatMap((a) => assignedTaskIds(a, data)),
      ...(data.assignments ?? []).flatMap((a) =>
        a.taskId && (a.status === "pending" || a.status === "uncertain")
          ? [a.taskId]
          : [],
      ),
      ...(data.workflows?.runs ?? []).flatMap((r) =>
        r.taskId && r.state.kind === "waiting" ? [r.taskId] : [],
      ),
      ...(data.designs ?? []).filter(isOpen).map((d) => d.taskId),
      // Its agent ended, and the task is not completed yet.
      ...(data.completions ?? [])
        .filter((c) => !hasEnded(c))
        .map((c) => c.taskId),
      ...(data.roadmaps ?? []).flatMap(({ state, steps }) =>
        state.kind === "running"
          ? steps.flatMap((s) => (isOver(s.state) ? [] : [s.taskId]))
          : [],
      ),
    ]),
  );
}

// What still blocks a task. One that Ducky could not read may still be open.
export function blockers(task: Task) {
  if (task.completed || !task.relations) return;
  const { tasks, unchecked } = task.relations.blockedBy;
  const open = tasks.filter((t) => !t.completed);
  const count = open.length + unchecked;
  return count ? { open, unchecked, count } : undefined;
}

// Undefined when there is nothing to say, or when Ducky cannot tell.
export function taskState(
  task: Task,
  data: Snapshot,
  busy: Set<string>,
): TaskState | undefined {
  if (task.completed || !task.relations) return;
  const blocked = blockers(task);
  if (blocked) return { kind: "blocked", count: blocked.count };
  // Without its agents and pull requests, a task may have started.
  if (toolsProblem(data.errors) || pullsProblem(data.errors)) return;
  if (busy.has(task.id) || taskPRs(task.id, data).length) return;
  // A linked pull request that is not in the list may be open.
  if (task.prUrls?.length) return;
  return { kind: waitsForText(task, data) ? "text" : "ready" };
}

export const stateLabel = (state: TaskState) =>
  state.kind !== "blocked"
    ? { ready: "Ready", text: confirmLabel }[state.kind]
    : `Blocked by ${state.count} ${state.count === 1 ? "task" : "tasks"}`;

export const fixOf = (pr: PR, data: Snapshot) =>
  data.fixes?.find((f) => f.url.toLowerCase() === pr.url.toLowerCase());

export const findingOf = (pr: PR, data: Snapshot) =>
  data.findings?.find((f) => f.url.toLowerCase() === pr.url.toLowerCase());

// The agent got the findings, and pushed nothing and answered nothing.
export const unhandled = (pr: PR, data: Snapshot) =>
  findingOf(pr, data)?.sent?.state === "nothing";

export const unhandledLabel = "Findings not handled";

// An agent could not solve them, and no workflow does.
export const conflictsRemain = (pr: PR, data: Snapshot) =>
  !!pr.conflicts &&
  fixOf(pr, data)?.state === "remain" &&
  !handlesConflicts(pr, data);

// The workflow of a task: the one that goes on, or the last one.
export const runOf = (taskId: string, { workflows }: Snapshot) =>
  workflows?.runs
    .filter((r) => r.taskId === taskId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];

export const designOf = (taskId: string, { designs }: Snapshot) =>
  designs?.find((d) => d.taskId === taskId);

// A new design of the task takes the place of its earlier workflow.
const designing = (taskId: string, data: Snapshot) => {
  const design = designOf(taskId, data);
  return !!design && isOpen(design);
};

// A review in Ducky waits for the owner before its pull request. Nothing else says it.
const holdsReview = ({ dismissed, local, state }: ShownRun) =>
  !!local && !dismissed && state.kind === "waiting" && !!state.you;

// The workflows that need the owner: those that ended, those where a blocked agent needs
// an answer, those that hold a review in Ducky, and those whose project is not found.
export const urgentRuns = (data: Snapshot) =>
  (data.workflows?.runs ?? []).filter(
    (run) =>
      (needsLook(run) ||
        askingBlock(run) ||
        holdsReview(run) ||
        lacksProject(run)) &&
      !(run.taskId && designing(run.taskId, data)),
  );

// What the owner answered to the last final check, and what goes on then.
const answered = (run: ShownRun, event: CheckEvent): ShownRun => ({
  ...run,
  checks: run.checks?.map((c, i, all) =>
    i === all.length - 1 ? { ...c, events: [...c.events, event] } : c,
  ),
  state: resumedState("final"),
  seen: undefined,
});

// The last block, once the owner answered it.
export function withAnswers(blocks: Block[], answers: string[]): Block[] {
  const { answer, events, ...block } = blocks.at(-1)!;
  const replies = answer?.answers ?? [];
  // One text for several questions stays one.
  const isEach = replies.length === answers.length;
  const sent: BlockEvent = {
    ...{ kind: "sent", at: new Date().toISOString(), by: "you" },
    text: isEach
      ? inOneMessage(
          replies.map(({ question }, i) => ({
            ...{ question, text: answers[i] },
            by: isOfOwner({ answer }, i, { answers }) ? undefined : "lead",
          })),
        )
      : answers[0],
    ...(isEach && { answers }),
    // The next check sends it.
    unsent: true,
    requestId: crypto.randomUUID(),
  };
  return [
    ...blocks.slice(0, -1),
    { ...block, answer, events: [...events, sent] },
  ];
}

// The designs, once Ducky accepted a change of the workflows. An answer can be for a
// designer.
export const withDesigner = (
  designs: ShownDesign[] | undefined,
  request: WorkflowRequest,
) =>
  designs?.map((design): ShownDesign =>
    request.type === "answer" &&
    request.id === design.builder.requestId &&
    request.block === askedByDesigner(design)?.block.id
      ? {
          ...{ ...design, state: { kind: "working" } },
          blocks: withAnswers(design.blocks!, request.answers),
        }
      : design,
  );

// What Ducky knows once it accepted a change of the workflows.
export function withWorkflow(
  known: NonNullable<Snapshot["workflows"]> = { saved: [], runs: [] },
  request: WorkflowRequest,
  // The teams of the projects, for who answers without a choice of the project.
  follows?: Snapshot["follows"],
): NonNullable<Snapshot["workflows"]> {
  const { merging = [], runs } = known;
  const at = new Date().toISOString();
  if (
    request.type === "save" ||
    request.type === "place" ||
    request.type === "rule"
  )
    return withEdit({ workflows: known }, { on: "workflow", request })
      .workflows!;
  if (request.type === "merging" || request.type === "guard") {
    const { sourceId } = request;
    const old = mergingOf(merging, sourceId);
    const by = request.type === "merging" ? request.answering : undefined;
    return {
      ...(by
        ? withWorkflow(known, { type: "answering", sourceId, by }, follows)
        : known),
      merging: [
        ...merging.filter((m) => m.sourceId !== sourceId),
        request.type === "guard"
          ? { ...old, guarded: request.guarded }
          : {
              ...{ ...old, by: request.by },
              since: request.by === "lead" ? at : undefined,
            },
      ],
    };
  }
  if (request.type === "answering") {
    const { by, sourceId } = request;
    const { answering } = known;
    return {
      ...known,
      answering: withChoice({ answering, follows }, sourceId, by),
    };
  }
  if (request.type === "approving") {
    const { by, sourceId } = request;
    const others = known.approving?.filter((a) => a.sourceId !== sourceId);
    return { ...known, approving: [...(others ?? []), { by, sourceId }] };
  }
  if (request.type === "stacking") {
    const { on, sourceId } = request;
    const others = known.stacking?.filter((s) => s.sourceId !== sourceId) ?? [];
    return { ...known, stacking: on ? [...others, { sourceId }] : others };
  }
  return {
    ...known,
    runs: runs.map((run): ShownRun => {
      if (run.id !== request.id) return run;
      const { local, state } = run;
      if (request.type === "improve" || request.type === "replaced")
        return withFindings(run, request);
      if (request.type === "resend" || request.type === "anyway") {
        if (!local) return run;
        if (request.type === "anyway" && request.head)
          return { ...run, state: resumedState("open") };
        const { unanswered: _, ...known } = local;
        return request.type === "resend"
          ? { ...run, local: known, state: resumedState("fix") }
          : {
              ...run,
              local: { ...known, anyway: true },
              state: resumedState("open"),
            };
      }
      if (request.type === "review") {
        const steps = run.steps.map((step) =>
          step.requestId === request.requestId
            ? {
                ...{ ...step, review: "waiting" as const },
                ...{ left: undefined, reason: undefined },
              }
            : step,
        );
        // The others still work, or it starts after them.
        return !run.result &&
          state.kind === "waiting" &&
          !["fix", "final", ...(local ? ["open"] : [])].includes(state.step)
          ? { ...run, steps }
          : {
              ...{ ...run, steps, state: resumedState("review") },
              ...{ result: undefined, seen: undefined },
            };
      }
      if (request.type === "done")
        return local
          ? {
              ...{ ...run, dismissed: true, seen: undefined },
              local: { ...local, done: { at, by: "you" } },
              state: {
                ...{ kind: "stopped", reason: endedAs.you, at },
                step: "step" in state ? state.step : "final",
              },
            }
          : run;
      if (request.type === "tried")
        return {
          ...run,
          checks: run.checks?.map((c) =>
            c.requestId === request.check ? { ...c, tried: at } : c,
          ),
        };
      if (request.type === "recheck")
        return answered(run, { kind: "again", at, text: request.text });
      if (request.type === "reply")
        return answered(run, {
          ...{ kind: "sent", at, to: "author", text: request.text },
          // Ducky chose another one, which comes with the next answer.
          requestId: crypto.randomUUID(),
        });
      if (request.type === "answer") {
        const block = askingBlock(run)?.block;
        if (block?.id !== request.block) return run;
        return {
          ...{ ...run, state: resumedState(placeOf(block, !!local)) },
          blocks: withAnswers(run.blocks!, request.answers),
        };
      }
      if (request.type === "dismiss" && isWatching(run))
        return { ...run, seen: true };
      if (request.type === "resume") {
        if (state.kind !== "stopped") return run;
        const { unsure: _, ...known } = run;
        return { ...known, state: resumedState(state.step) };
      }
      return {
        ...run,
        state:
          request.type === "stop" && state.kind === "waiting"
            ? {
                kind: "stopped",
                step: state.step,
                reason: "You stopped it.",
                at,
              }
            : state,
        dismissed: true,
      };
    }),
  };
}

// What the lists say about a task: if it is ready or blocked, where its design and its
// workflow are, and what its pull requests need.
// Whether a workflow that is not the one of this result still runs on its task.
export const worksBeside = (
  { id, taskId }: Pick<ShownCompletion, "id" | "taskId">,
  { workflows }: Pick<Snapshot, "workflows">,
) =>
  !!workflows?.runs.some(
    (r) =>
      r.taskId === taskId &&
      r.id !== id &&
      !r.dismissed &&
      r.state.kind === "waiting",
  );

export function taskNote(task: Task, data: Snapshot, busy: Set<string>) {
  const click = clickOn(["Task:" + task.id], data);
  if (click) {
    const tone = click.tone === "passed" ? "done" : click.tone;
    return { text: click.label, tone, stuck: false };
  }
  const state = taskState(task, data, busy);
  const prs = taskPRs(task.id, data);
  const stuck = prs.filter((p) => p.conflicts);
  const fixing = stuck.filter((p) => fixOf(p, data)?.state === "fixing");
  const conflicts = stuck.some(
    (p) => !fixing.includes(p) && !handlesConflicts(p, data),
  );
  const ignored = prs.some((p) => unhandled(p, data));
  const answering = prs.some(
    (p) => findingOf(p, data)?.sent?.state === "working",
  );
  const run = runOf(task.id, data);
  const open = designing(task.id, data);
  const last = completionOf(data.completions, task.id);
  const ended = last && !worksBeside(last, data) ? last : undefined;
  // Once its agent says that nothing has to change, its workflow has nothing left.
  const result = ended && describeCompletion(ended);
  const at =
    run && !run.dismissed && !open && !ended ? runLabel(run) : undefined;
  const design = designOf(task.id, data);
  // Once the owner decided, only a later change of the file is news.
  const drawn =
    design &&
    (open || (design.state.kind === "approved" && design.state.changed))
      ? designLabel(design)
      : undefined;
  const texts = [
    ...(state ? [stateLabel(state)] : []),
    ...(drawn ? [drawn.label] : []),
    ...(at ? [at.label] : []),
    ...(result ? [result.label] : []),
    ...(conflicts ? ["Conflicts"] : []),
    ...(fixing.length ? ["Fixing conflicts"] : []),
    ...(ignored ? [unhandledLabel] : []),
    ...(answering ? ["Fixing the findings"] : []),
  ];
  if (!texts.length) return;
  return {
    // The workflow and its pull request can say the same.
    text: [...new Set(texts)].join(" · "),
    tone:
      conflicts ||
      ignored ||
      (state && state.kind !== "ready") ||
      drawn?.tone === "waiting" ||
      drawn?.tone === "failed" ||
      at?.tone === "waiting" ||
      result?.tone === "waiting"
        ? "waiting"
        : fixing.length ||
            answering ||
            drawn?.tone === "running" ||
            at?.tone === "running" ||
            result?.tone === "running"
          ? "running"
          : "done",
    stuck: stuck.some((p) => !handlesConflicts(p, data)),
  };
}

export type Entry =
  | { kind: "Agent"; value: Agent }
  | { kind: "PR"; value: PR }
  | { kind: "Task"; value: Task }
  | { kind: "Plan"; value: Plan }
  | { kind: "Workflow"; value: ShownRun }
  | { kind: "Design"; value: ShownDesign }
  | { kind: "Result"; value: ShownCompletion }
  | { kind: "Roadmap"; value: ShownRoadmap & { title: string } }
  | { kind: "Lesson"; value: Lesson & { title: string } }
  | { kind: "Compass"; value: CompassHead & { id: string; title: string } }
  | { kind: "Garden"; value: GardenHead }
  | { kind: "Branch"; value: Health & { id: string; title: string } }
  | { kind: "Tool"; value: MissingTool };

export type QueueItem = { entry: Entry; reason: string; tone: string };

export const agentEntry = (value: Agent): Entry => ({ kind: "Agent", value });

export const prEntry = (value: PR): Entry => ({ kind: "PR", value });

export const taskEntry = (value: Task): Entry => ({ kind: "Task", value });

export const planEntry = (value: Plan): Entry => ({ kind: "Plan", value });

// Its key is the item of its notification.
export const runEntry = (value: ShownRun): Entry => ({
  kind: "Workflow",
  value,
});

// Its key is the item of its notification.
export const designEntry = (value: ShownDesign): Entry => ({
  kind: "Design",
  value,
});

// How a task without a pull request ended. Its key is the item of its notification.
export const resultEntry = (value: ShownCompletion): Entry => ({
  kind: "Result",
  value,
});

// Its key is the item of its notification. The page calls it a plan, and it has no title
// of its own.
export const roadmapEntry = (value: ShownRoadmap): Entry => ({
  kind: "Roadmap",
  value: { ...value, title: roadmapTitle(value) },
});

// The default branch of a repository. Its key is the item of its notification.
export function branchEntry(value: Health): Entry {
  const { branch, repository } = value;
  const red = redOf(value);
  const title = `${shortName(repository)} · ${red ? healthLabel(value, red) : branch}`;
  return {
    kind: "Branch",
    value: { ...value, id: healthItem(repository), title },
  };
}

export const roadmapTitle = ({ steps }: ShownRoadmap) =>
  steps.length === 1 ? "Plan with 1 step" : `Plan with ${steps.length} steps`;

// Why a plan needs the owner. A workflow already says it for its own step.
export function roadmapNeed({ state, steps }: ShownRoadmap) {
  const titles = steps.map((s) => s.title);
  if (state.kind === "proposed")
    return {
      reason: state.revises ? "New version to approve" : "Plan to approve",
      detail: new Intl.ListFormat("en").format(
        // A long plan does not fit in a card.
        steps.length > 6
          ? [...titles.slice(0, 5), `${steps.length - 5} more`]
          : titles,
      ),
    };
  const stuck = steps.flatMap(({ state, title }) =>
    stepNeedsOwner(state) &&
    "reason" in state &&
    !(state.kind === "held" && state.told)
      ? [{ title, reason: state.reason }]
      : [],
  );
  if (state.kind !== "running" || !stuck.length) return;
  const [{ title, reason }] = stuck;
  return {
    reason: "Plan · Needs you",
    detail:
      stuck.length > 1
        ? `${stuck.length} steps need you.`
        : `${title}: ${reason}`,
  };
}

export function planStatus({ state }: Pick<Plan, "state">, paused: boolean) {
  switch (state.kind) {
    case "stopped":
      return {
        tone: "waiting",
        label: state.asks ? "Your choice" : "Not started",
        detail: state.reason,
      };
    case "unconfirmed":
      return { tone: "failed", label: "Unconfirmed", detail: state.reason };
    case "waiting":
      return {
        tone: "idle",
        label: paused ? "Paused" : "Waiting",
        detail: state.note,
      };
  }
}

export function key(e: Entry) {
  return e.kind === "PR"
    ? (repositoryOf(e.value.url) ?? "") + "#" + e.value.number
    : e.kind === "Branch"
      ? e.value.id
      : e.kind === "Lesson"
        ? lessonItem(e.value.projectId)
        : e.kind === "Compass"
          ? compassItem(e.value.projectId)
          : e.kind === "Garden"
            ? gardenItem(e.value.projectId)
            : e.kind + ":" + e.value.id;
}

// Numbers repeat across repositories, so name the repository when the view
// holds pull requests of several.
export function pullRepository(
  repository: string | undefined,
  { prs }: Pick<Snapshot, "prs">,
) {
  const names = new Set(prs.map((p) => repositoryOf(p.url)));
  if (!repository || names.size < 2) return;
  const short = shortName(repository);
  const sameShort = [...names].filter((n) => n && shortName(n) === short);
  return sameShort.length > 1 ? repository : short;
}

export function pullLabel(
  number: number,
  repository: string | undefined,
  data: Pick<Snapshot, "prs">,
) {
  const name = pullRepository(repository, data);
  return (name ? name + " " : "") + "#" + number;
}

export const label = (e: Entry, data: Pick<Snapshot, "prs">) =>
  e.kind === "PR"
    ? pullLabel(e.value.number, repositoryOf(e.value.url), data)
    : e.kind === "Task" && isWritten(e.value.id)
      ? "Work"
      : key(e);

export function linkedTasks(
  e: Extract<Entry, { kind: "Agent" | "PR" }>,
  data: Snapshot,
) {
  if (e.kind === "Agent") {
    const ids = taskIds(e.value, data);
    return data.tasks.filter((task) => ids.includes(task.id));
  }
  return data.tasks.filter((task) => linksTask(e.value, task));
}

// The checkout of a task's projects, or undefined when they have none or several.
export function taskCheckout(task: Task, { projects = [] }: Snapshot) {
  const ids = new Set(
    projects.filter((p) => inProject(task, p)).map((p) => p.sourceId),
  );
  return ids.size === 1 ? [...ids][0] : undefined;
}

// The tools that know a checkout, that its project uses, and that are answering. None
// while Git cannot read it. Without a project, one that a project of this checkout uses.
export function toolsOf(
  data: Snapshot,
  sourceId?: string,
  project?: Pick<DuckyProject, "services">,
): OrchestratorId[] {
  // A team is in no tool. It takes those that a project can use now.
  if (sourceId && isTeamId(sourceId)) {
    const { errors, sources = [] } = data;
    const used = sources.flatMap((s) => toolsOf(data, s.id));
    return orchestratorId.options.filter(
      (id) => !errors[id] && (!sources.length || used.includes(id)),
    );
  }
  const source = data.sources?.find((p) => p.id === sourceId);
  if (!source || source.outage?.blocked) return [];
  const own = project
    ? [project]
    : (data.projects ?? []).filter((p) => p.sourceId === sourceId);
  return source.orchestrators.filter(
    (id) => !own.length || own.some((p) => usesTool(p, id)),
  );
}

// Why no bot of a checkout can use this tool: the owner removed it from its project.
export function removedTool(
  tool: OrchestratorId,
  { projects = [], sources }: Snapshot,
  sourceId: string,
) {
  const own = projects.filter((p) => p.sourceId === sourceId);
  const without = own.filter((p) => !usesTool(p, tool));
  // Another project of the checkout can still wait for it.
  const answers = sources
    ?.find((s) => s.id === sourceId)
    ?.orchestrators.includes(tool);
  return without.length && (answers || without.length === own.length)
    ? toolOff(tool, own[0])
    : undefined;
}

// Why nothing can start in a checkout now.
export const sourceProblem = (source?: SourceProject) =>
  source?.outage?.blocked ? source.outage.reason : undefined;

// Why nothing can start in a project now. Only the overview has the latest answer.
export function projectProblem(
  project: Pick<DuckyProject, "id"> | undefined,
  overview: Snapshot,
) {
  const known = overview.projects?.find((p) => p.id === project?.id);
  if (known && !hasAgents(known)) return agentsOff;
  return known?.outage?.blocked ? known.outage.reason : undefined;
}

// The same only without an agent tool, for what goes on by itself after an outage.
export const offIn = (projectId: string | undefined, overview: Snapshot) =>
  projectProblem(projectId ? { id: projectId } : undefined, overview) ===
  agentsOff
    ? agentsOff
    : undefined;

// Why some agents can be missing in a list.
export const toolsProblem = (errors: Snapshot["errors"]) =>
  orchestratorId.options.flatMap((tool) => errors[tool] ?? [])[0];

// Why nothing can be asked to an agent of this tool now.
export const toolProblem = (tool: OrchestratorId, overview: Snapshot) =>
  overview.errors[tool] && `${orchestratorNames[tool]} does not answer now.`;

// The address that opens an agent in its tool, from any device.
export const appLink = ({ orchestrator, url }: Agent) => {
  const { link } = toolOf(orchestrator);
  return link && url?.startsWith(link) ? url : undefined;
};

// The one bound project a global card belongs to, or undefined when none or several do.
export function projectFor(e: Entry, data: Snapshot) {
  const projects = data.projects ?? [];
  if (e.kind === "Plan")
    return projects.find((p) => p.id === e.value.request.projectId);
  // The page of each one says it.
  if (e.kind === "Branch")
    return projects.find((p) => healthItem(p.repository) === e.value.id);
  if (
    e.kind === "Workflow" ||
    e.kind === "Design" ||
    e.kind === "Result" ||
    e.kind === "Roadmap" ||
    e.kind === "Lesson" ||
    e.kind === "Compass" ||
    e.kind === "Garden"
  )
    return projects.find((p) => p.id === e.value.projectId);
  // Several projects can wait for the same one.
  if (e.kind === "Tool") return;
  if (e.kind === "Agent" && e.value.chat)
    return projects.find((p) => p.id === e.value.chat);
  const byWorkspace =
    e.kind === "Agent"
      ? projects.filter((p) => p.workspaceId === e.value.workspace?.id)
      : [];
  if (byWorkspace.length === 1) return byWorkspace[0];
  const tasks = e.kind === "Task" ? [e.value] : linkedTasks(e, data);
  const repository = e.kind === "PR" ? repositoryOf(e.value.url) : undefined;
  const here = repository
    ? projects.filter((p) => p.repository.toLowerCase() === repository)
    : projects;
  const byTask = here.filter((p) => tasks.some((t) => inProject(t, p)));
  // A project whose list is the one of its repository holds every pull request of its
  // repository, and so does a project without a list.
  const matches =
    byTask.length || !repository ? byTask : here.filter(hasEveryPull);
  return matches.length === 1 ? matches[0] : undefined;
}

export function linked(e: Entry, data: Snapshot) {
  const records: Entry[] = [];
  if (
    e.kind === "Plan" ||
    e.kind === "Workflow" ||
    e.kind === "Design" ||
    e.kind === "Result" ||
    e.kind === "Roadmap" ||
    e.kind === "Lesson" ||
    e.kind === "Compass" ||
    e.kind === "Garden" ||
    e.kind === "Branch" ||
    e.kind === "Tool"
  )
    return records;
  if (e.kind === "Agent") {
    const agents = prAgents(data);
    records.push(...linkedTasks(e, data).map(taskEntry));
    records.push(
      ...data.prs
        .filter((pr) => agents.get(pr.url)?.some((a) => a.id === e.value.id))
        .map(prEntry),
    );
  } else if (e.kind === "Task") {
    records.push(...taskPRs(e.value.id, data).map(prEntry));
    records.push(
      ...data.agents
        .filter((agent) => taskIds(agent, data).includes(e.value.id))
        .map(agentEntry),
    );
  } else {
    records.push(...linkedTasks(e, data).map(taskEntry));
    records.push(...(prAgents(data).get(e.value.url) ?? []).map(agentEntry));
  }
  return records;
}

// A pull request without CI has nothing to wait for.
export const isApproved = (pr: PR) =>
  !pr.draft &&
  !pr.conflicts &&
  pr.review === "approved" &&
  (!pr.ci || pr.ci === "passed");

export const approvedFilter = "approved · ready";

// Whether the final check of a workflow says when this pull request can be merged.
const saysIfReady = (pr: PR, { workflows }: Snapshot) =>
  !!workflows?.runs.some(
    (run) =>
      run.pull?.url.toLowerCase() === pr.url.toLowerCase() &&
      run.steps.some((s) => s.id === "final") &&
      !run.dismissed &&
      !run.seen &&
      run.state.kind !== "stopped",
  );

// The default branches that need the owner. Only the overview knows each repair,
// because two projects can share a repository.
const redBranches = (
  { health = [] }: Snapshot,
  overview: Snapshot,
): QueueItem[] =>
  health.flatMap((h) => {
    const red = redOf(h);
    if (!red || repairOf(h, overview)) return [];
    return {
      entry: branchEntry(h),
      ...(red.kind === "broken"
        ? { tone: "failed", reason: "Broken" }
        : { tone: "waiting", reason: "Not tested" }),
    };
  });

// What needs the owner, the most urgent kind first. For the page of a project, it comes from
// the overview, so that the number is the same as in the panel beside every page.
export const queue = (page: Snapshot, overview = page) =>
  splitQueue(page, overview).needs;

// `clicked` is what the owner already acted on, which does not need them now.
export function splitQueue(page: Snapshot, overview = page) {
  const [own] = (page !== overview && page.held) || [];
  const data = own ? projectView(own.projectId, overview) : page;
  const items = [...redBranches(data, overview), ...toolQueue(data)];
  for (const plan of data.plans?.list ?? []) {
    if (plan.state.kind === "waiting") continue;
    const { tone, label } = planStatus(plan, false);
    items.push({ entry: planEntry(plan), tone, reason: "Plan · " + label });
  }
  for (const roadmap of data.roadmaps ?? []) {
    const need = roadmapNeed(roadmap);
    if (need)
      items.push({
        entry: roadmapEntry(roadmap),
        tone: "waiting",
        reason: need.reason,
      });
  }
  items.push(...lessonQueue(data), ...compassQueue(data), ...gardenQueue(data));
  items.push(...outsideNeeds(data));
  const reviews = (data.designs ?? []).filter(needsReview);
  const urgent = urgentRuns(data);
  const ended = (data.completions ?? []).filter((c) => !hasEnded(c));
  const unread = ended.filter((c) => c.unread);
  // A workflow speaks for its agents, also after the owner dismissed it. What they do
  // later is other work. It does not know what an agent asks the owner to read.
  const told = (agent: Agent) =>
    progressOf(agent).kind !== "needs-you" &&
    data.workflows?.runs.some((run) => {
      const { state, dismissed } = run;
      if (state.kind === "waiting" && !askingBlock(run) && !holdsReview(run))
        return false;
      if (!agentsOf(run, data.assignments).has(agent.id)) return false;
      if (endedQuietly(run, agent, data.assignments)) return true;
      return "at" in state && state.at
        ? Date.parse(agent.updatedAt) <= Date.parse(state.at)
        : !dismissed;
    });
  for (const agent of data.agents.filter(
    (a) =>
      needsOwner(a) &&
      !told(a) &&
      !speaksFor(a, data.designs) &&
      // The result of an older release has its own item.
      !unread.some((c) =>
        data.assignments?.some(
          (x) => x.requestId === c.id && x.agentId === a.id,
        ),
      ),
  ))
    items.push({
      entry: agentEntry(agent),
      tone: progressTone(agent),
      reason: progressLabel(agent),
    });
  for (const agent of data.agents.filter(asksPermission))
    items.push({
      ...{ entry: agentEntry(agent), tone: "waiting" },
      reason: permissionLabel,
    });
  for (const design of reviews) {
    const { tone, label } = designLabel(design);
    items.push({ entry: designEntry(design), tone, reason: label });
  }
  for (const result of ended) {
    const { label, needsYou, tone } = describeCompletion(result);
    // One to read waits for the workflow that works on the same task.
    if (needsYou && !(result.unread && worksBeside(result, data)))
      items.push({ entry: resultEntry(result), tone, reason: label });
  }
  for (const run of urgent) {
    const { tone, label } = runLabel(run);
    items.push({ entry: runEntry(run), tone, reason: label });
  }
  for (const run of data.workflows?.runs ?? [])
    if (toTryOf(run))
      items.push({
        ...{ entry: runEntry(run), tone: "waiting" },
        reason: "To try yourself",
      });
  // The pull requests that have a task in the list.
  const owned = new Set<PR>();
  for (const task of data.tasks) {
    const prs = taskPRs(task.id, data);
    for (const p of prs) owned.add(p);
    // The design or the workflow says it for its task.
    const said = [...reviews, ...urgent].some((x) => x.taskId === task.id);
    const reasons = [
      ...(!said && prs.some((p) => conflictsRemain(p, data))
        ? ["Conflicts remain"]
        : []),
      ...(!said && prs.some((p) => unhandled(p, data)) ? [unhandledLabel] : []),
    ];
    if (reasons.length)
      items.push({
        entry: taskEntry(task),
        tone: "waiting",
        reason: reasons.join(" · "),
      });
  }
  for (const p of data.prs) {
    const reasons = [
      ...(!owned.has(p) && unhandled(p, data) ? [unhandledLabel] : []),
      ...prReasons(p, below(p, data.prs), handlesConflicts(p, data)).filter(
        (reason) => reason !== readyLabel || !saysIfReady(p, data),
      ),
    ];
    if (reasons.length)
      items.push({
        entry: prEntry(p),
        tone:
          p.ci === "failed"
            ? "failed"
            : reasons.every((r) => r === readyLabel)
              ? "passed"
              : "waiting",
        reason: reasons.join(" · "),
      });
  }
  const { needs = [], clicked = [] } = Object.groupBy(items, ({ entry }) =>
    clickOn([key(entry)], data) ? "clicked" : "needs",
  );
  return { needs, clicked };
}

export function age(date?: string) {
  if (!date || !Number.isFinite(Date.parse(date))) return "—";
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000));
  return m < 1
    ? "now"
    : m < 60
      ? m + "m"
      : m < 1440
        ? Math.floor(m / 60) + "h"
        : Math.floor(m / 1440) + "d";
}

// The same in a sentence, such as "2h ago".
export const ago = (date?: string) => age(date).replace(/\d+.$/, "$& ago");

// The same after a verb, such as "read just now".
export const since = (date?: string) => ago(date).replace("now", "just now");

export function events(data: Snapshot) {
  const agents = data.agents.filter((a) => !a.chat);
  return [...agents.map(agentEntry), ...data.prs.map(prEntry)]
    .flatMap((entry) => {
      if (
        (entry.kind !== "Agent" && entry.kind !== "PR") ||
        !entry.value.updatedAt
      )
        return [];
      const text =
        entry.kind === "Agent"
          ? entry.value.provider + " · " + progressLabel(entry.value)
          : label(entry, data) +
            (entry.value.ci ? " · CI " + entry.value.ci : "");
      return [
        {
          entry,
          label: text,
          at: entry.value.updatedAt,
          tone:
            entry.kind === "Agent"
              ? progressTone(entry.value)
              : (entry.value.ci ?? "idle"),
        },
      ];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
