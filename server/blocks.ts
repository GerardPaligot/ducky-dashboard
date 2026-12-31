// What the Chief of Staff reads about one blocked agent, and its one answer. `unblock.ts`
// decides what follows.
import { isDeepStrictEqual } from "node:util";
import { howToAsk } from "../shared/asking.ts";
import {
  answererOf,
  blockPath,
  blockState,
  chiefOf,
  noChief,
  openBlock,
  withUnsent,
} from "../shared/blocked.ts";
import { lastCheck } from "../shared/final.ts";
import { fixOf } from "../shared/improvements.ts";
import {
  questionLimit,
  type Block,
  type BlockedStep,
  type Unblocking,
} from "../shared/schema/blocks.ts";
import { reasonLimit } from "../shared/schema/checks.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { mergesItself } from "../shared/workflows-deciders.ts";
import { blockedNames } from "../shared/workflows-words.ts";
import { type BlockKey } from "./access.ts";
import { type Context } from "./context.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";
import { changeBlock, workAt, worksOf } from "./works.ts";

// The launch of the agent that does a step now. The one of a fix is its last one.
export function launchAt(
  run: Run,
  step: BlockedStep,
  projects: Pick<Stores["projects"], "assignment">,
  // The one of several reviewers, or of the design.
  launch = "",
): Assignment | undefined {
  if (step === "code" || step === "commit" || step === "open")
    return projects.assignment(run.id);
  if (step === "review" || step === "design")
    return projects.assignment(launch);
  if (step === "fix")
    return projects.assignment(
      (run.next.local ? run.local?.sends?.at(-1)?.requestId : fixOf(run)) ?? "",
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
  "bots" | "checks" | "projects" | "roadmaps" | "team" | "workflows"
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
  const answers = sourceId && {
    answering: stores.checks.answering(),
    follows: stores.team.followsOf(sourceId),
  };
  if (!answers || answererOf(answers, sourceId) !== "lead")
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
// work.
export function findBlock(
  stores: Pick<Stores, "checks" | "designs" | "projects" | "workflows">,
  key: string,
): BlockKey | undefined {
  const id = stores.checks.ownerOf(hashOf(key));
  const run = id && worksOf(stores).find((r) => r.blocks?.at(-1)?.id === id);
  return run ? { runId: run.id, blockId: id } : undefined;
}

export const howToUnblock = {
  send: `All your answers as JSON, once: one of these for each question, in their order, ${questionLimit} at most.`,
  answers: [
    { answer: "answer", question: "…", message: "…", reason: "…" },
    {
      ...{ answer: "ask", because: howToAsk.because },
      ...{ question: "…", message: "…", reason: "…" },
    },
  ],
  because: howToAsk.reasons,
  rules: [
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself with answer.",
    `Each text has at most ${reasonLimit} characters.`,
    "The agent gets all the messages together after your turn. With ask, the owner answers that question first.",
  ],
};

const over = () =>
  refuse(401, "This look is over, so its answer changes nothing. Stop here.");

function waitingFor(
  ducky: Context,
  { runId, blockId }: BlockKey,
): { run: Run; block: Block } | undefined {
  const run = workAt(ducky, runId);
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

export async function receiveAnswer(
  ducky: Context,
  key: BlockKey,
  value: Unblocking,
): Promise<Answer> {
  // The first answer counts. The same one again is a retry after a lost response.
  const known = () => {
    const known = workAt(ducky, key.runId)?.blocks?.find(
      (b) => b.id === key.blockId,
    )?.answer;
    if (!known) return;
    return isDeepStrictEqual(known.answers, value.answers)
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
  const { asked } = found.block;
  // Each question waits for its own answer there.
  if (asked && asked.questions.length !== value.answers.length)
    return refuse(
      400,
      `This agent asked ${asked.questions.length} questions, in \`questions\`. Give one answer for each, in that order.`,
    );
  const answer = { at: new Date().toISOString(), ...value };
  changeBlock(ducky, key.runId, found.block, { ...found.block, answer });
  return ok();
}

// What became of a blocked agent, for an agent that reads it.
export const historyOf = ({ answer, at, events, said, step, why }: Block) => ({
  at,
  step: blockedNames[step],
  why,
  agentSaid: said,
  chiefOfStaff: answer?.answers,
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
    // The words of the owner, one for each answer of the Chief of Staff.
    ownersAnswers: event.kind === "sent" ? event.answers : undefined,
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
      blockedStep: { name: blockedNames[block.step], why: block.why },
      agentSaid: block.said,
      // It waits inside its turn.
      questions: block.asked?.questions,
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
