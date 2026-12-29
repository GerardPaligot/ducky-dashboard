import { usesOf } from "../../../shared/schema/kinds.ts";
import { launchPrompt } from "../../../shared/launch.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../../../shared/schema/launch.ts";
import {
  type Condition,
  type Plan,
  type PlanState,
} from "../../../shared/schema/plans.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { stepsAfter } from "../../../shared/workflows-steps.ts";
import { ago, commitId } from "./basics.ts";
import {
  bots,
  link,
  project,
  prs as others,
  reviewers,
  task,
  workflow,
  writer,
} from "./workflows.ts";

// The tasks of the recipes that have a planned agent, or many agents that finished.
const [taster] = reviewers;
const swift = bots.find((b) => b.name === "Swift")!;

const timer = task(51, "Show one step at a time");
const phone = task(52, "Send the shopping list to a phone");
const photos = task(53, "Load the photos faster");
const search = task(54, "Search by ingredient");
const paper = task(55, "Print a recipe on one page");
const calories = task(56, "Show the calories of a meal", { completed: true });
const rate = task(57, "Rate a recipe with stars");

function block(blocked: Task, { id, title, url }: Task) {
  blocked.relations = {
    ...blocked.relations!,
    blockedBy: { tasks: [{ id, title, url, completed: false }], unchecked: 0 },
  };
}

block(phone, timer);
block(search, timer);
block(paper, timer);

export const tasks = [timer, phone, photos, search, paper, calories, rate];

const pull = (number: number, of: Task, more: Partial<PR>): PR => ({
  ...others[0],
  number,
  headRefOid: commitId("c0" + number),
  title: of.title,
  url: link(number),
  branch: "recipes-" + number,
  taskId: of.id,
  ...more,
});

export const prs = [
  pull(61, timer, { review: "approved", mergeState: "allowed" }),
  pull(62, photos, { draft: true }),
];

const worker = (
  name: string,
  of: Task,
  bot: Bot,
  minutes: number,
  more: Partial<Agent>,
) => {
  const id = "demo-recipes-" + name;
  const requestId = crypto.randomUUID();
  const { account, orchestrator, provider } = bot.settings;
  return {
    agent: {
      ...{ id, account, orchestrator, provider },
      canStop: true,
      canOpen: false,
      launchId: requestId,
      title: agentName({ taskId: of.id, bot, profile: usesOf(bot.kind)[0] }),
      workspace: { id: "recipes-" + name, name: of.title },
      taskId: of.id,
      taskLinks: [{ taskId: of.id, via: "agent" }],
      status: "idle",
      updatedAt: ago(minutes),
      ...more,
    } satisfies Agent as Agent,
    assignment: {
      ...{ requestId, orchestrator, provider },
      projectId: project.id,
      workspaceId: "recipes-" + name,
      taskId: of.id,
      botId: bot.id,
      profile: usesOf(bot.kind)[0],
      agentId: id,
      createdAt: ago(minutes + 10),
      status: "started",
    } satisfies Assignment as Assignment,
  };
};

const onPull = (number: number): Partial<Agent> => ({
  prNumber: number,
  prRepository: project.repository,
  prVia: "branch",
  branch: "recipes-" + number,
  branchPRs: [link(number)],
});

const rater = worker("rate", rate, swift, 6, {
  status: "running",
  stage: "Drawing the stars",
});

const workers = [
  worker("timer", timer, writer, 50, onPull(61)),
  worker("photos", photos, swift, 2, {
    ...onPull(62),
    status: "running",
    stage: "Measuring the list of recipes",
  }),
  // The owner started it, so it takes no place.
  rater,
  ...[writer, ...reviewers, writer].map((bot, i) =>
    worker("calories-" + i, calories, bot, 300 - i * 20, {}),
  ),
];

export const agents = workers.map((w) => w.agent);

export const assignments = workers.map((w) => w.assignment);

function plan(
  number: number,
  of: Task,
  bot: Bot,
  minutes: number,
  waits: { condition: Condition; awaited: string },
  { state = { kind: "waiting" }, on }: { state?: PlanState; on?: PR } = {},
): Plan {
  const id = "30000000-0000-4000-8000-0000000000" + number;
  const request = {
    ...{ requestId: id, projectId: project.id, taskId: of.id },
    ...bot.settings,
    profile: usesOf(bot.kind)[0],
    bot: { id: bot.id, instructions: bot.instructions },
    prNumber: on?.number,
    revision: on?.headRefOid,
    instructions: "",
  };
  const prompt = launchPrompt(request, {
    ...{ agents: [], errors: {}, issues: [] },
    ...{ prs, projects: [project], tasks },
  });
  const steps: ApprovedLaunch["workflow"] = on
    ? undefined
    : stepsAfter(request, {
        ...{ workflow, bots, project, base: "main" },
        ids: {
          open: crypto.randomUUID(),
          fix: crypto.randomUUID(),
          review: { [taster.id]: crypto.randomUUID() },
          conflicts: [crypto.randomUUID()],
        },
      });
  return {
    ...{ id, state, ...waits },
    title: of.title,
    request: { ...request, prompt, workflow: steps },
    createdAt: ago(minutes),
  };
}

export const plans = [
  plan(52, phone, writer, 120, {
    condition: { type: "pr", number: 61 },
    awaited: timer.title,
  }),
  plan(
    53,
    photos,
    taster,
    20,
    {
      condition: { type: "agent", id: "demo-recipes-photos" },
      awaited: photos.title,
    },
    { on: prs[1] },
  ),
  plan(
    54,
    search,
    writer,
    400,
    { condition: { type: "pr", number: 30 }, awaited: "Name each ingredient" },
    {
      state: { kind: "stopped", reason: "#30 was closed without a merge." },
    },
  ),
  plan(
    55,
    paper,
    writer,
    90,
    { condition: { type: "task", id: calories.id }, awaited: calories.title },
    {
      state: {
        kind: "unconfirmed",
        reason:
          "The start was not confirmed, so Ducky does not try again. Check Paseo.",
      },
    },
  ),
  plan(
    57,
    rate,
    writer,
    60,
    {
      condition: { type: "pr", number: 29 },
      awaited: "Give each recipe an address",
    },
    {
      state: {
        ...{ kind: "stopped", asks: true },
        reason: `An agent already works on this task: “${rater.agent.title}”.`,
      },
    },
  ),
];
