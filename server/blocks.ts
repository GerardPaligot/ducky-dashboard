// What the Chief of Staff reads about one blocked agent, and its one answer. `unblock.ts`
// decides what follows.
import { isDeepStrictEqual } from "node:util";
import { howToAsk } from "../shared/asking.ts";
import {
  answererOf,
  blockPath,
  blockState,
  canCheckAgain,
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
  type NothingLeft,
  type Unblocking,
} from "../shared/schema/blocks.ts";
import { reasonLimit, type CheckEvent } from "../shared/schema/checks.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Roadmap } from "../shared/schema/roadmaps.ts";
import { type Run, type Workflow } from "../shared/schema/workflows.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { resumedState } from "../shared/workflows-runs.ts";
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

const plannedIn = (roadmaps: Roadmap[], { id }: Pick<Run, "id">) =>
  roadmaps
    .filter((r) => r.state.kind === "running")
    .flatMap((r) => r.steps)
    .find((s) => s.launch.requestId === id);

// The step of a plan at work that this workflow does.
export const plannedStep = (
  { roadmaps }: Pick<Stores, "roadmaps">,
  run: Pick<Run, "id">,
) => plannedIn(roadmaps.list(), run);

const inPlan = (roadmaps: Roadmap[], { id }: Pick<Run, "id">) =>
  roadmaps.some((r) => r.steps.some((s) => s.launch.requestId === id));

const chiefIn = (
  rules: Pick<AnswerRules, "bots" | "workflows">,
  sourceId?: string,
) =>
  sourceId
    ? chiefOf(rules.bots, sourceId, workflowOf(rules.workflows, sourceId).final)
    : undefined;

export const chiefFor = (
  stores: Pick<Stores, "bots" | "projects" | "workflows">,
  run: Run,
) =>
  chiefIn(
    { bots: stores.bots.list(), workflows: stores.workflows.list() },
    projectOf(stores, run)?.sourceId,
  );

// Who answers the blocked agents of this project, as the owner chose.
function answererFor(stores: Rules, sourceId?: string) {
  return sourceId
    ? answererOf(
        {
          answering: stores.checks.answering(),
          follows: stores.team.followsOf(sourceId),
        },
        sourceId,
      )
    : "you";
}

// What says who answers the blocked agents of a project.
export type AnswerRules = {
  by: ReturnType<typeof answererFor>;
  sourceId?: string;
  bots: Bot[];
  workflows: Workflow[];
  roadmaps: Roadmap[];
};

// Each list is read only where a rule needs it.
function rulesFor(stores: Rules, run: Run): AnswerRules {
  const sourceId = projectOf(stores, run)?.sourceId;
  return {
    by: answererFor(stores, sourceId),
    sourceId,
    get bots() {
      return stores.bots.list();
    },
    get workflows() {
      return stores.workflows.list();
    },
    get roadmaps() {
      return stores.roadmaps.list();
    },
  };
}

export function whyOwnerAnswers(
  run: Run,
  rules: AnswerRules,
): string | undefined {
  const { by } = rules;
  const isOver = by === "later" && !!openBlock(run)?.block.later?.passed;
  return by === "lead" || isOver
    ? whyNobodyElse(run, rules)
    : "You answer the blocked agents of this project.";
}

// Nobody does after a restore, until the owner looked at it.
export const waitsForOwner = (run: Run, rules: AnswerRules) =>
  rules.by === "later" && !run.restored && !whyNobodyElse(run, rules);

// Why the owner answers this blocked agent, and not the Chief of Staff. Read again just
// before each start and each message.
export const whyOwner = (stores: Rules, run: Run) =>
  whyOwnerAnswers(run, rulesFor(stores, run));

// Whether the Chief of Staff answers this work once the owner had their time.
export const waitsFirst = (stores: Rules, run: Run) =>
  waitsForOwner(run, rulesFor(stores, run));

// Whether somebody answers its agent in its task, now or after the time of the owner.
export const isRead = (stores: Rules, run: Run) =>
  !whyOwner(stores, run) || waitsFirst(stores, run);

// The reasons that no choice of who answers can end.
function whyNobodyElse(run: Run, rules: AnswerRules): string | undefined {
  const { sourceId = "" } = rules;
  if (!workflowOf(rules.workflows, sourceId).on)
    return "The workflow of this project is off, so the Chief of Staff answers no agent.";
  if (!run.taskId)
    return "This work has no task, so the Chief of Staff answers no agent.";
  // A task without a plan has no such rule.
  if (inPlan(rules.roadmaps, run) && !plannedIn(rules.roadmaps, run))
    return "The plan of this task is not at work any more, so the Chief of Staff answers no agent.";
  if (!chiefIn(rules, sourceId)) return noChief;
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

// The same, with the other answer that this blocked agent can get.
export function howFor(ducky: Context, { runId }: BlockKey) {
  const run = workAt(ducky, runId);
  const block = run && openBlock(run)?.block;
  return block && canCheckAgain(block, run.next.local)
    ? {
        ...howToUnblock,
        nothingLeft: {
          send: { nothingLeft: "<why nothing is left to do>" },
          about:
            "Instead of the answers, when the agent did what the final check asked for, or when nothing of it is left to do. Ducky starts a new final check of the same commit, and the agent gets nothing.",
        },
      }
    : howToUnblock;
}

// What a new check of the same commit changes about the workflow. As with Resume, the owner
// looked at it.
export function checkedAgain({ unsure }: Run): Partial<Run> {
  const others = unsure?.filter((step) => step !== "final");
  return {
    ...{ state: resumedState("final"), seen: undefined },
    // CI can run again for the same commit, and has its whole time again.
    seenHead: undefined,
    unsure: others?.length ? others : undefined,
  };
}

// The blocked agent has nothing left to do, so a new final check of the same commit follows.
// Both change at once, so that a crash starts it once. False when something else happened.
export function checkAgain(
  stores: Pick<Stores, "designs" | "projects" | "workflows">,
  id: string,
  block: Block,
  by: "lead" | "you",
  { talk, text }: { talk?: true; text?: string } = {},
) {
  const run = stores.workflows.run(id);
  const last = run && lastCheck(run);
  if (!last) return false;
  const at = new Date().toISOString();
  const event: CheckEvent =
    by === "you"
      ? { kind: "again", at, unchanged: true, talk, text }
      : // This one counts for the limit of the checks in a row.
        { kind: "outdated", at, unchanged: true };
  const over = { kind: "over", at, how: "on", check: by } as const;
  return changeBlock(
    stores,
    id,
    block,
    { ...block, events: [...block.events, over] },
    {
      ...(by === "you" && { ...checkedAgain(run), restored: undefined }),
      checks: [
        ...run.checks!.slice(0, -1),
        { ...last, events: [...last.events, event] },
      ],
    },
  );
}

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
  value: Unblocking | NothingLeft,
): Promise<Answer> {
  const settles = "nothingLeft" in value ? value.nothingLeft : undefined;
  const answers = "answers" in value ? value.answers : undefined;
  // The first answer counts. The same one again is a retry after a lost response.
  const known = () => {
    const known = workAt(ducky, key.runId)?.blocks?.find(
      (b) => b.id === key.blockId,
    );
    if (!known?.answer && !known?.nothingLeft) return;
    return known.nothingLeft?.reason === settles &&
      isDeepStrictEqual(known.answer?.answers, answers)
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
  const at = new Date().toISOString();
  if (settles !== undefined) {
    if (!canCheckAgain(found.block, found.run.next.local))
      return refuse(
        409,
        "Only an agent that got the work back from a final check can have nothing left to do. Send `answers` instead.",
      );
    changeBlock(ducky, key.runId, found.block, {
      ...found.block,
      nothingLeft: { at, reason: settles },
    });
    return ok();
  }
  // Each question waits for its own answer there.
  if (asked && asked.questions.length !== answers!.length)
    return refuse(
      400,
      `This agent asked ${asked.questions.length} questions, in \`questions\`. Give one answer for each, in that order.`,
    );
  const answer = { at, answers: answers! };
  changeBlock(ducky, key.runId, found.block, { ...found.block, answer });
  return ok();
}

// What became of a blocked agent, for an agent that reads it.
export const historyOf = ({
  answer,
  at,
  events,
  nothingLeft,
  place,
  said,
  step,
  why,
}: Block) => ({
  at,
  step: blockedNames[place ?? step],
  why,
  agentSaid: said,
  chiefOfStaff: answer?.answers,
  nothingLeftToDo: nothingLeft?.reason,
  then: events.map((event) => ({
    what:
      event.kind === "over"
        ? event.check
          ? "a new final check of the same commit"
          : event.how
        : event.kind === "sent" && event.unsent
          ? "not sent"
          : event.kind,
    by:
      event.kind === "sent"
        ? event.by
        : event.kind === "over"
          ? event.check
          : undefined,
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
      blockedStep: {
        name: blockedNames[block.place ?? block.step],
        why: block.why,
      },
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
      how: howFor(ducky, key),
      only: `This key opens ${blockPath} and nothing else.`,
    }),
  );
}
