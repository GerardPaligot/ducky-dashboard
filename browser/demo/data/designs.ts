import { usesOf } from "../../../shared/schema/kinds.ts";
import { launchBranch, launchPrompt } from "../../../shared/launch.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Block } from "../../../shared/schema/blocks.ts";
import { type Design } from "../../../shared/schema/designs.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../../../shared/schema/launch.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { type ShownRun } from "../../../shared/schema/workflows.ts";
import { showRun } from "../../../shared/workflows-runs.ts";
import { stepsAfter } from "../../../shared/workflows-steps.ts";
import { ago } from "./basics.ts";
import {
  bots,
  challenger,
  designed,
  designer,
  project,
  reviewers,
  workflow,
  writer,
} from "./workflows.ts";

const mealPlan = `Show one week at a time, and let the reader drop a recipe on a day.

## Problem Statement
A family that cooks each evening decides again every day. Once this is solved, they
choose the meals of a week in one go, and see them without a network.

## Recommended Approach
A new page **Week** has seven days, from Monday. Each day holds up to three recipes.

| Before | After |
| --- | --- |
| A recipe has **Save** | A recipe has **Save** and **Add to a day** |
| The shopping list is for one recipe | The shopping list can be for the week |

- \`GET /api/weeks/2026-W03\` returns the recipes of each day.
- \`PUT /api/weeks/2026-W03/days/2\` replaces those of one day.

## To decide
1. Does a past week stay? Recommended: yes, for the last eight weeks.
2. Can two people change the same week? Recommended: the last change wins.

## Notes
The other approach was a list without days. It is faster to build, but it does not say
what to cook today. The plan can tell when somebody is away, so it stays on the device
until the reader shares it.

## Testing
A week that starts in one year and ends in the next one.

# Steps for the builder

## Files
- \`app/week/page.tsx\`: new. The page **Week**.
- \`app/recipes/actions.tsx\`: add **Add to a day** after **Save**.
- \`server/weeks.ts\`: new. The two routes.

## Data
\`Week = { id: string; days: { recipes: string[] }[] }\`, always with seven days.

## Steps
1. Write the type and its storage, with its tests.
2. Add the two routes. Check that a fourth recipe on a day is refused.
3. Build the page with an empty week, then with recipes.
4. Add the button to the page of a recipe.

## Tests
\`server/weeks.test.ts\`: a day keeps three recipes at most, and week 1 can start in December.

## Check
Run the tests, then add a recipe to Tuesday without a network.

## Do not change
The shopping list of one recipe.
`;

const photo = `Read the text on the device, then let the reader correct it before it is saved.

## Problem Statement
A reader with a cookbook types each recipe by hand. One photo of the page must be enough.

## Recommended Approach
**New recipe** gets a button **From a photo**. It fills in the title, the ingredients and
the steps, and marks what it is not sure of.

## To decide
Is the photo kept? Recommended: no.

## Notes
The other approach sends the photo to a server. It reads handwriting better, but the
photo would leave the device.

# Steps for the builder

## Files
- \`app/photos/read.ts\`: new. Reads the text of a photo on the device.
- \`app/recipes/new.tsx\`: the button **From a photo**.

## Steps
1. Read the text, and split it into a title, ingredients and steps.
2. Fill in the form, and mark each line that is not sure.

## Tests
\`app/photos/read.test.ts\`: a page with two columns, and one without a title.

## Do not change
How a recipe is saved.
`;

const doubts = `1. **Two readers can lose a meal.** Both open Tuesday, and each adds a recipe. \`PUT\` replaces
   the whole day, so the first recipe is gone. Add and remove one recipe at a time instead.
2. **Week 53 is missing.** The address uses the number of the week. At the end of a long
   year, the page would open week 1 of the wrong year. Say which calendar counts, and test it.
3. **The shopping list can be old.** It is copied from the week once. When a meal changes, the
   list keeps the old ingredients. Read it from the week each time.

I checked the page of a recipe and the shopping list. I found no problem in the rest.
`;

// Enough to tell two texts apart, and to look like a version.
export function versionOf(text: string) {
  let hash = 5381;
  for (const letter of text)
    hash = (Math.imul(hash, 33) ^ letter.codePointAt(0)!) >>> 0;
  return hash.toString(16).padStart(64, "0");
}

export const pathOf = (title: string) =>
  `specs/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;

export const opinionPathOf = (path: string) =>
  path.replace(/\.md$/, "-opinion.md");

// A design, and what its file and the one of its last opinion hold. Absent while nobody
// wrote them.
export type Record = { design: Design; file?: string; opinion?: string };

function build(id: string, task: Task): ApprovedLaunch {
  const { instructions, settings } = writer;
  const request = {
    ...{ requestId: id, projectId: project.id, taskId: task.id },
    ...settings,
    profile: usesOf(writer.kind)[0],
    bot: { id: writer.id, instructions },
    design: { kind: "follow" as const },
    instructions: "",
  };
  const data = { agents: [], errors: {}, issues: [], prs: [], tasks: [task] };
  return {
    ...request,
    prompt: launchPrompt(request, { ...data, projects: [project] }),
    workflow: stepsAfter(request, {
      ...{ workflow, bots, project, base: "main" },
      ids: {
        open: crypto.randomUUID(),
        fix: crypto.randomUUID(),
        review: Object.fromEntries(
          reviewers.map((b) => [b.id, crypto.randomUUID()]),
        ),
        conflicts: [crypto.randomUUID()],
      },
    }),
  };
}

const record = (
  number: number,
  task: Task,
  minutes: number,
  file?: string,
): Record => {
  const start = "20000000-0000-4000-8000-0000000000" + number;
  return {
    design: {
      id: start + "1",
      projectId: project.id,
      taskId: task.id,
      title: task.title,
      path: pathOf(task.title),
      createdAt: ago(minutes),
      build: build(start + "2", task),
      bots: [writer, ...reviewers],
      checks: [],
    },
    file,
  };
};

export const worktreeOf = ({ build }: Design) => ({
  id: "recipes-design-" + build.requestId.slice(-3),
  branch: launchBranch(build.requestId),
});

type Job = "design" | "build" | "challenge";

const agentIdOf = (design: Design, job: Job) =>
  "demo-" + worktreeOf(design).id + "-" + job;

const review = record(1, designed.review, 24, mealPlan);
const working = record(2, designed.working, 9);
const asking = record(4, designed.asking, 11);
const approved = record(3, designed.approved, 90, photo);
approved.design.end = {
  kind: "approved",
  text: photo,
  version: versionOf(photo),
  at: ago(40),
  by: "lead",
};
approved.design.checks = [
  {
    id: "20000000-0000-4000-8000-000000000034",
    version: versionOf(photo),
    at: ago(44),
    answer: {
      ...{ kind: "approve", at: ago(40) },
      reason:
        "It solves the task without a server, and each step names its file. The code of the form is as the design says.",
      decisions: ["The photo is not kept, as the design recommends."],
    },
  },
];

// The Chief of Staff read it, and asks the owner.
review.design.checks = [
  {
    id: "20000000-0000-4000-8000-000000000014",
    version: versionOf(mealPlan),
    at: ago(8),
    answer: {
      ...{ kind: "ask", at: ago(6), because: "loss" },
      question:
        "Should a past week stay for eight weeks, or be deleted at once?",
      reason:
        "The task does not say how long the app keeps what a family ate, and the choice is hard to change later.",
      recommend: { do: "approve" },
    },
  },
];

review.opinion = doubts;
review.design.opinions = [
  {
    id: "20000000-0000-4000-8000-000000000013",
    path: opinionPathOf(review.design.path),
    version: versionOf(mealPlan),
  },
];

// What a designer asked. The Chief of Staff answered for the owner here for a while.
const asked = (
  minutes: number,
  { design }: Record,
  block: Pick<Block, "said" | "asked" | "answer" | "events">,
): Block => ({
  ...{ id: crypto.randomUUID(), step: "design", at: ago(minutes) },
  ...{ agentId: agentIdOf(design, "design"), updatedAt: ago(minutes) },
  why: block.asked
    ? "Its agent has a question, and waits inside its turn."
    : "The designer ended without a design.",
  ...block,
});

const useFirst =
  "Suggest first what goes bad first. The page of the pantry already has these dates.";

// Its question is settled, and it writes again.
working.design.blocks = [
  asked(6, working, {
    said: "Before I choose an approach: must a suggestion use **what goes bad first**, or what the reader has most of? I recommend the first one.",
    answer: {
      at: ago(4),
      answers: [
        {
          answer: "answer",
          question: "What must a suggestion use first?",
          message: useFirst,
          reason:
            "The task says that nothing must be thrown away, and the designer recommends it too.",
        },
      ],
    },
    events: [
      {
        ...{ kind: "sent", at: ago(3), by: "lead", text: useFirst },
        requestId: crypto.randomUUID(),
      },
    ],
  }),
];

const levels = [
  "Who says how hard a recipe is?",
  "Can the old recipes stay without a level?",
  "Where does the level go on a phone?",
];

// It waits inside its turn, with two questions for the owner.
asking.design.blocks = [
  asked(7, asking, {
    said: levels.map((text, i) => `${i + 1}. ${text}`).join("\n"),
    asked: { id: "levels", questions: levels },
    answer: {
      at: ago(5),
      answers: [
        {
          ...{ answer: "ask", because: "scope", question: levels[0] },
          message: "The person who writes the recipe. Readers cannot vote.",
          reason:
            "The task does not say it, and votes of readers need an account for each one.",
        },
        {
          ...{ answer: "ask", because: "scope", question: levels[1] },
          message: "Yes. Show nothing for a recipe without a level.",
          reason:
            "Somebody else has to read each old recipe to give it a level.",
        },
        {
          ...{ answer: "answer", question: levels[2] },
          message: "Next to the time, on the same line.",
          reason: "There is room, and a small choice is easy to change later.",
        },
      ],
    },
    events: [],
  }),
];

export const records = [review, working, approved, asking];

const agentOf = (
  design: Design,
  {
    job,
    status,
    minutes,
  }: {
    job: Job;
    status: Agent["status"];
    minutes: number;
  },
) => {
  const { build, taskId, title } = design;
  const { bot, requestId, stage } = {
    design: {
      ...{ bot: designer, requestId: design.id },
      stage: "Comparing two approaches",
    },
    build: {
      ...{ bot: writer, requestId: build.requestId },
      stage: "Reading the design",
    },
    challenge: {
      ...{ bot: challenger, requestId: design.opinions?.at(-1)?.id ?? "" },
      stage: "Reading the design",
    },
  }[job];
  const { id: workspaceId, branch } = worktreeOf(design);
  const id = agentIdOf(design, job);
  const { provider, account } = bot.settings;
  const working = status === "running";
  return {
    agent: {
      ...{ id, provider, account, branch, taskId, status },
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      launchId: requestId,
      title: agentName({ taskId, bot, profile: usesOf(bot.kind)[0] }),
      workspace: { id: workspaceId, name: title },
      taskLinks: [{ taskId, via: "agent" }],
      unread: status === "done",
      // Its task has the question.
      asksInTask: status === "waiting" || undefined,
      stage: working ? stage : undefined,
      updatedAt: ago(minutes),
    } satisfies Agent as Agent,
    assignment: {
      ...{ requestId, projectId: project.id, workspaceId, taskId, provider },
      botId: bot.id,
      profile: usesOf(bot.kind)[0],
      orchestrator: "paseo",
      agentId: id,
      branchOf: job === "build" ? undefined : build.requestId,
      createdAt: ago(minutes + 10),
      status: "started",
    } satisfies Assignment as Assignment,
  };
};

const workers = [
  agentOf(review.design, { job: "design", status: "done", minutes: 8 }),
  agentOf(review.design, { job: "challenge", status: "done", minutes: 5 }),
  agentOf(working.design, { job: "design", status: "running", minutes: 1 }),
  agentOf(asking.design, { job: "design", status: "waiting", minutes: 7 }),
  agentOf(approved.design, { job: "design", status: "done", minutes: 45 }),
  agentOf(approved.design, { job: "build", status: "running", minutes: 2 }),
];

export const agents = workers.map((w) => w.agent);

export const assignments = workers.map((w) => w.assignment);

// The builder of the approved one works, and its team waits.
export const run: ShownRun = showRun({
  id: approved.design.build.requestId,
  projectId: project.id,
  taskId: approved.design.taskId,
  title: approved.design.title,
  botId: writer.id,
  createdAt: ago(40),
  next: approved.design.build.workflow!,
  state: { kind: "waiting", step: "code" },
});
