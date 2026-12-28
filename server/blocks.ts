// What the Chief of Staff reads about one blocked agent, and its one answer. `unblock.ts`
// decides what follows.
import { howToAsk } from "../shared/asking.ts";
import {
  answeringOf,
  blockPath,
  blockState,
  chiefOf,
  noChief,
  openBlock,
  withUnsent,
} from "../shared/blocked.ts";
import { lastCheck } from "../shared/final.ts";
import {
  type Block,
  type BlockedStep,
  type Unblocking,
} from "../shared/schema/blocks.ts";
import { reasonLimit } from "../shared/schema/checks.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { mergesItself, stepNames, workflowOf } from "../shared/workflows.ts";
import { type BlockKey } from "./access.ts";
import { type Context } from "./context.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";

// The launch of the agent that does a step now. The one of a fix is its last one.
export function launchAt(
  run: Run,
  step: BlockedStep,
  projects: Pick<Stores["projects"], "assignment">,
  // The one of several reviewers.
  launch = "",
): Assignment | undefined {
  if (step === "code" || step === "commit" || step === "open")
    return projects.assignment(run.id);
  if (step === "review") return projects.assignment(launch);
  if (step === "fix")
    return projects.assignment(
      (run.next.local ? run.local?.sends?.at(-1) : run.next.fix)?.requestId ??
        "",
    );
  if (step === "conflicts")
    return (run.next.conflicts?.requestIds ?? [])
      .flatMap((id) => projects.assignment(id) ?? [])
      .at(-1);
  const sent = lastCheck(run)?.events.findLast((e) => e.kind === "sent");
  return sent && projects.assignment(sent.requestId);
}

type Rules = Pick<
  Stores,
  "bots" | "checks" | "projects" | "roadmaps" | "workflows"
>;

const projectOf = ({ projects }: Pick<Stores, "projects">, run: Run) =>
  projects.list().find((p) => p.id === run.projectId);

// The step of a plan at work that this workflow does.
export const plannedStep = (
  { roadmaps }: Pick<Stores, "roadmaps">,
  { id }: Pick<Run, "id">,
) =>
  roadmaps
    .list()
    .filter((r) => r.state.kind === "running")
    .flatMap((r) => r.steps)
    .find((s) => s.launch.requestId === id);

const inPlan = (
  { roadmaps }: Pick<Stores, "roadmaps">,
  { id }: Pick<Run, "id">,
) =>
  roadmaps.list().some((r) => r.steps.some((s) => s.launch.requestId === id));

export function chiefFor(
  stores: Pick<Stores, "bots" | "projects" | "workflows">,
  run: Run,
) {
  const sourceId = projectOf(stores, run)?.sourceId;
  if (!sourceId) return;
  const { final } = workflowOf(stores.workflows.list(), sourceId);
  return chiefOf(stores.bots.list(), sourceId, final);
}

// Why the owner answers this blocked agent, and not the Chief of Staff. Read again just
// before each start and each message.
export function whyOwner(stores: Rules, run: Run): string | undefined {
  const sourceId = projectOf(stores, run)?.sourceId;
  if (
    !sourceId ||
    answeringOf(stores.checks.answering(), sourceId).by !== "lead"
  )
    return "You answer the blocked agents of this project.";
  if (!workflowOf(stores.workflows.list(), sourceId).on)
    return "The workflow of this project is off, so the Chief of Staff answers no agent.";
  if (!run.taskId)
    return "This work has no task, so the Chief of Staff answers no agent.";
  // A task without a plan has no such rule.
  if (inPlan(stores, run) && !plannedStep(stores, run))
    return "The plan of this task is not at work any more, so the Chief of Staff answers no agent.";
  if (!chiefFor(stores, run)) return noChief;
}

// Why Ducky does not start an agent of this workflow again by itself. The owner gave that
// away together with the merge.
export function whyNotAgain(stores: Rules, run: Run): string | undefined {
  const { bots, checks, workflows } = stores;
  const sourceId = projectOf(stores, run)?.sourceId;
  const data = {
    bots: bots.list(),
    workflows: {
      ...{ saved: workflows.list(), runs: [] },
      merging: checks.merging(),
    },
  };
  if (!sourceId || !mergesItself(sourceId, data))
    return "You start the agents of this project again.";
}

// The blocked agent that this key belongs to, as long as it is the last one of its
// workflow.
export function findBlock(
  { checks, workflows }: Pick<Stores, "checks" | "workflows">,
  key: string,
): BlockKey | undefined {
  const id = checks.ownerOf(hashOf(key));
  const run = id && workflows.runs().find((r) => r.blocks?.at(-1)?.id === id);
  return run ? { runId: run.id, blockId: id } : undefined;
}

export const howToUnblock = {
  send: "One of these as JSON, once.",
  answer: { answer: "answer", message: "…", reason: "…" },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ question: "…", message: "…", reason: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself with answer.",
    `Each text has at most ${reasonLimit} characters.`,
    "The message goes to the blocked agent after your turn. With ask, the owner reads it first and can change it.",
  ],
};

const over = () =>
  refuse(401, "This look is over, so its answer changes nothing. Stop here.");

function waitingFor(
  ducky: Context,
  { runId, blockId }: BlockKey,
): { run: Run; block: Block } | undefined {
  const run = ducky.workflows.run(runId);
  const open = run && openBlock(run);
  return open?.block.id === blockId &&
    open.state.kind === "looking" &&
    !run!.dismissed &&
    run!.state.kind === "waiting" &&
    !whyOwner(ducky, run!)
    ? { run: run!, block: open.block }
    : undefined;
}

// Whoever has the key of an agent that ended is not that agent.
async function isAlive(ducky: Context, { blockId }: BlockKey) {
  const { projects, workflowEngine } = ducky;
  const record = projects.assignment(blockId);
  return isAtWork(await workflowEngine.turnOf(record, await ducky.directory()));
}

const sameAnswer = ({ answer: known }: Block, value: Unblocking) =>
  known?.kind === value.answer &&
  known.reason === value.reason &&
  known.message === value.message &&
  known.question === ("question" in value ? value.question : undefined) &&
  known.because === ("because" in value ? value.because : undefined);

export async function receiveAnswer(
  ducky: Context,
  key: BlockKey,
  value: Unblocking,
): Promise<Answer> {
  // The first answer counts. The same one again is a retry after a lost response.
  const known = () => {
    const block = ducky.workflows
      .run(key.runId)
      ?.blocks?.find((b) => b.id === key.blockId);
    if (!block?.answer) return;
    return sameAnswer(block, value)
      ? ok()
      : refuse(409, "Ducky already has another answer of this look.");
  };
  const before = known();
  if (before) return before;
  if (!waitingFor(ducky, key) || !(await isAlive(ducky, key))) return over();
  // Something can have happened while the tools answered.
  const meanwhile = known();
  if (meanwhile) return meanwhile;
  const found = waitingFor(ducky, key);
  if (!found) return over();
  const { answer: kind, ...words } = value;
  const answer = { kind, at: new Date().toISOString(), ...words };
  ducky.workflows.changeBlock(key.runId, found.block, {
    ...found.block,
    answer,
  });
  return ok();
}

// What became of a blocked agent, for an agent that reads it.
export const historyOf = ({ answer, at, events, said, step, why }: Block) => ({
  at,
  step: stepNames[step],
  why,
  agentSaid: said,
  chiefOfStaff: answer && {
    ...{ answer: answer.kind, because: answer.because },
    question: answer.question,
    message: answer.message,
    reason: answer.reason,
  },
  then: events.map((event) => ({
    what:
      event.kind === "over"
        ? event.how
        : event.kind === "sent" && event.unsent
          ? "not sent"
          : event.kind,
    by: event.kind === "sent" ? event.by : undefined,
    askedInTheConversation: event.kind === "sent" ? event.talk : undefined,
    message: event.kind === "sent" ? event.text : undefined,
    reason: "reason" in event ? event.reason : undefined,
  })),
});

export async function describeBlock(
  ducky: Context,
  key: BlockKey,
): Promise<Answer> {
  if (!waitingFor(ducky, key) || !(await isAlive(ducky, key))) return over();
  const { run, block } = waitingFor(ducky, key) ?? {};
  if (!run || !block) return over();
  const { projects, roadmaps } = ducky;
  const planned = plannedStep({ roadmaps }, run);
  const record = launchAt(run, block.step, projects, block.launch);
  return ok(
    withoutAddresses({
      readAt: new Date().toISOString(),
      task: { id: run.taskId, title: run.title },
      stepOfThePlan: planned && {
        reason: planned.reason,
        direction: planned.direction || undefined,
      },
      blockedStep: { name: stepNames[block.step], why: block.why },
      agentSaid: block.said,
      worktreeOfTheAgent:
        record?.workspaceId ??
        "Ducky does not know it. Read the branch of the task.",
      pullRequest: run.pull,
      earlierAnswers: withUnsent(
        run.blocks!.slice(0, -1),
        (id) => !!projects.assignment(id),
      )
        .filter((b) => blockState(b).kind !== "looking")
        .map(historyOf),
      how: howToUnblock,
      only: `This key opens ${blockPath} and nothing else.`,
    }),
  );
}
