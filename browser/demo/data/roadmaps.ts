import { chiefOfStaff } from "../../../shared/chat.ts";
import { agentName, chatName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type ShownGoal } from "../../../shared/schema/goals.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import {
  type ShownRoadmap,
  type ShownStep,
} from "../../../shared/schema/roadmaps.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { ago, commitId } from "./basics.ts";
import { bots as team } from "./bots.ts";
import { work } from "./folders.ts";
import { nameOf } from "./launches.ts";
import { android } from "./projects.ts";
import { asanaTasks, shortcuts } from "./tasks.ts";
import * as recipes from "./workflows.ts";
import { withServices } from "../../../shared/services.ts";

// A plan to approve in Browser, two that run beside a proposal in Recipes, and one that runs
// in a project of its own.
const repository = "example/plants";

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/plants",
  name: "Plants",
  repository,
  workspaceCount: 1,
  workspaces: [{ id: "ws-7", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "plants",
  sourceId: source.id,
  workspaceId: "ws-7",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "plants",
  repository,
});

const claude = {
  orchestrator: "paseo",
  account: "claude",
  provider: "claude",
} as const;

const bot = (sourceId: string, name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId, name, picture: "bird", kind: "implementer", settings: claude },
  ...{ instructions: "", comments: false },
  ...more,
});

const lead = (sourceId: string) =>
  bot(sourceId, chiefOfStaff.name, {
    ...chiefOfStaff,
    picture: "dog",
    kind: "chief",
  });

const leads = [android, recipes.source.id, source.id].map(lead);
export const [, , chief] = leads;
export const gardener = bot(source.id, "Gardener", { picture: "worm" });
export const botanist = bot(source.id, "Botanist", { picture: "snail" });

export const doubter = bot(source.id, "Doubter", {
  picture: "panda",
  kind: "challenger",
});

export const bots = [...leads, gardener, botanist, doubter];

const talks = [
  ["browser", android],
  ["recipes", recipes.source.id],
  ["plants", source.id],
] as const;

// The conversations of the leads, for `chats.ts`.
export const conversations = talks.map(([projectId], i) => ({
  id: crypto.randomUUID(),
  ...{ projectId, botId: leads[i].id, orchestrator: "paseo" as const },
  agentId: "demo-lead-" + projectId,
}));

const none = { tasks: [], unchecked: 0 };

export const task = (
  number: number,
  title: string,
  name: string,
  more?: Partial<Task>,
): Task => ({
  id: `example/${name}#${number}`,
  title,
  url: "",
  project: name,
  projects: [{ id: "example/" + name, name }],
  relations: { blockedBy: none, blocking: none },
  ...more,
});

const [water, photo, weather, rain, timeline, space] = [
  task(81, "Remind me to water a plant", "plants", { completed: true }),
  task(82, "Add a photo to a plant", "plants"),
  task(83, "Read the weather of my town", "plants"),
  task(84, "Skip the watering when it rains", "plants"),
  task(85, "Show the photos of a plant in order", "plants"),
  task(95, "Save space for the photos", "plants"),
];
const [find, backup, units, note, calendar, frost, winter, album, feed] = [
  task(72, "Find a plant by its name", "plants", { completed: true }),
  task(73, "Keep the plants after a new install", "plants", {
    completed: true,
  }),
  task(74, "Choose liters or ounces", "plants", { completed: true }),
  task(75, "Write a note about a plant", "plants", { completed: true }),
  task(76, "Put each watering in the calendar", "plants", { completed: true }),
  task(77, "Warn me before a frost", "plants"),
  task(78, "Water less in winter", "plants"),
  task(79, "Print the photos of a year", "plants"),
  task(80, "Remind me to feed a plant", "plants"),
];
const garden = task(118, "Show the plants on a map of the garden", "plants");
const seeds = task(119, "Read the label of a packet of seeds", "plants");
const harvest = task(133, "Weigh the harvest of a year", "plants");
const soil = task(134, "Say which soil a plant needs", "plants");
const shed = task(135, "List the tools in the shed", "plants");
const amounts = task(90, "List the amounts in a table", "recipes");
const large = task(91, "Show the steps in large letters", "recipes");
const [words, filters, history, login, sync] = [
  task(101, "Find a recipe by a word", "recipes", { completed: true }),
  task(102, "Filter the recipes by time", "recipes"),
  task(103, "Remember the last searches", "recipes"),
  task(104, "Sign in with an email address", "recipes"),
  task(105, "Keep the recipes on two phones", "recipes"),
];

export const tasks = [
  ...[water, photo, weather, rain, timeline, space, amounts, large],
  ...[words, filters, history, login, sync],
  ...[find, backup, units, note, calendar, frost, winter, album, feed],
  ...[garden, seeds, harvest, soil, shed],
];

export const pullOf = (number: number, { id, title }: Task): PR => ({
  number,
  headRefOid: commitId("d0" + number),
  baseRefName: "main",
  isCrossRepository: false,
  title,
  url: `https://github.com/${id.split("#")[0]}/pull/${number}`,
  branch: "plan-" + number,
  taskId: id,
  ci: "passed",
  checks: [{ name: "Unit tests", status: "passed" }],
  review: "approved",
  mine: true,
  conflicts: false,
  mergeState: "allowed",
  unresolved: 0,
  updatedAt: ago(20),
});

const opened = pullOf(66, photo);

// Its final check goes on, as `in-review.ts` says.
export const reviewed: PR = { ...pullOf(120, garden), review: "pending" };

// Each one is at another moment of its review, as `long-steps.ts` says.
export const [weighed, dug, listed] = [
  pullOf(136, harvest),
  pullOf(137, soil),
  pullOf(138, shed),
].map((pr): PR => ({ ...pr, review: "pending" }));
dug.ci = "pending";

export const prs = [opened, reviewed, weighed, dug, listed];

const step = (
  key: string,
  { id, title, url }: Task,
  { id: botId }: Bot,
  reason: string,
  more?: Partial<ShownStep>,
): ShownStep => ({
  ...{ key, taskId: id, title, url, botId, reason },
  ...{ direction: "", after: [], changes: [] },
  state: { kind: "waiting" },
  launchId: crypto.randomUUID(),
  ...more,
});

const roadmap = (
  projectId: string,
  minutes: number,
  state: ShownRoadmap["state"],
  steps: ShownStep[],
  more?: Partial<ShownRoadmap>,
): ShownRoadmap => ({
  id: crypto.randomUUID(),
  ...{ projectId, state, steps },
  createdAt: ago(minutes),
  version: crypto.randomUUID(),
  ...more,
});

const merged = (number: number, task: Task): Partial<ShownStep> => {
  const { url } = pullOf(number, task);
  return { state: { kind: "done" }, finished: true, pull: { number, url } };
};

const [implementer, second] = team;
const [cook] = recipes.bots;
const swift = recipes.bots.find((b) => b.name === "Swift")!;
const [, , stopped, , shared] = recipes.workflows.runs;
const started = (id?: string) => recipes.tasks.find((t) => t.id === id)!;

export const spaceQuestion =
  "Can the app delete the photos that are older than one year?";

export const earlyNote = `Its code is ready. It waits for the merge of “${photo.title}”.`;

const speed = crypto.randomUUID();

export const roadmaps: ShownRoadmap[] = [
  roadmap(
    "browser",
    12,
    { kind: "proposed" },
    [
      step(
        "rules",
        asanaTasks[6],
        implementer,
        "It is late, and the audit cannot start before it.",
        { direction: "Keep the format of the file. The audit reads it." },
      ),
      step(
        "audit",
        asanaTasks[7],
        second,
        "It reads the rules that the first step changes.",
        { after: [{ step: "rules", until: "merged" }] },
      ),
      step(
        "shortcuts",
        shortcuts[1],
        implementer,
        "It changes other files, so it only waits for the same teammate.",
        {
          after: [{ step: "rules", until: "finished" }],
          changes: ["The text of the task is different."],
        },
      ),
    ],
    {
      message: {
        agentId: "demo-review",
        title: nameOf("demo-review"),
        text: "Check the restore on API 36 too, then say what is left.",
        reason: "Its review is the last thing before the merge.",
        state: { kind: "waiting" },
      },
    },
  ),
  roadmap(
    "recipes",
    200,
    { kind: "running", at: ago(190) },
    [
      step("share", started(shared.taskId), cook, "Most people ask for it.", {
        state: { kind: "ready" },
        pull: shared.pull,
        launchId: shared.id,
      }),
      step("screen", started(stopped.taskId), cook, "It is small and useful.", {
        state: { kind: "held", reason: "A review did not start.", told: true },
        pull: stopped.pull,
        launchId: stopped.id,
      }),
      step("amounts", amounts, swift, "The large letters need its new table.", {
        without: "It is one table, and the task shows how it looks.",
        state: {
          kind: "stopped",
          reason: "Choose a Claude account that is signed in.",
        },
      }),
      step(
        "letters",
        large,
        cook,
        "It shows the table of the step before it.",
        {
          after: [{ step: "amounts", until: "merged" }],
          designerId: recipes.designer.id,
          rules: recipes.workflows.rules,
          files: ["src/recipe/steps.tsx", "src/styles"],
        },
      ),
    ],
    { id: speed, name: "Speed" },
  ),
  roadmap("plants", 400, { kind: "running", at: ago(380) }, [
    step(
      "water",
      water,
      gardener,
      "Everything else builds on it.",
      merged(65, water),
    ),
    step("find", find, botanist, "The list is long already.", merged(67, find)),
    step(
      "backup",
      backup,
      gardener,
      "Nobody must lose a plant.",
      merged(68, backup),
    ),
    step("calendar", calendar, botanist, "Some people live in a calendar.", {
      after: [{ step: "water", until: "merged" }],
      state: { kind: "left" },
    }),
    step(
      "units",
      units,
      botanist,
      "It is small and useful.",
      merged(69, units),
    ),
    step("photo", photo, gardener, "The timeline needs photos.", {
      after: [{ step: "water", until: "merged" }],
      state: { kind: "ready" },
      stateAt: ago(25),
      finished: true,
      pull: { number: opened.number, url: opened.url },
    }),
    step("weather", weather, botanist, "The rain rule needs the weather.", {
      chooses: "lead",
      after: [{ step: "water", until: "merged" }],
      state: { kind: "working" },
    }),
    step("note", note, gardener, "It uses the page of a plant.", {
      after: [{ step: "find", until: "merged" }],
      ...merged(70, note),
    }),
    step("rain", rain, botanist, "It uses the reminders and the weather.", {
      direction: "Ask nothing when there is no network. Water as usual.",
      chooses: "lead",
      after: [{ step: "weather", until: "merged" }],
    }),
    step("timeline", timeline, gardener, "It shows what the photos are for.", {
      after: [{ step: "photo", until: "code" }],
      // It started before that merge, as `early-start.ts` says.
      state: { kind: "review", note: earlyNote },
      finished: true,
    }),
    step("frost", frost, botanist, "It reads the same weather.", {
      after: [{ step: "weather", until: "merged" }],
    }),
    step("winter", winter, botanist, "It changes the rule of the rain.", {
      after: [{ step: "rain", until: "merged" }],
    }),
    step("album", album, gardener, "It prints what the timeline shows.", {
      after: [{ step: "timeline", until: "merged" }],
    }),
    step("feed", feed, gardener, "It copies the reminders, once all is calm.", {
      after: [
        { step: "winter", until: "finished" },
        { step: "album", until: "merged" },
      ],
    }),
    // Its agent is blocked, as `blocked.ts` says.
    step("space", space, gardener, "The phone of a reader was full.", {
      state: { kind: "held", reason: spaceQuestion, told: true },
      stateAt: ago(10),
    }),
    step("garden", garden, gardener, "Some gardens have a hundred plants.", {
      direction: "Draw the map without an address and without a new account.",
      after: [{ step: "find", until: "merged" }],
      state: { kind: "review" },
      finished: true,
      pull: { number: reviewed.number, url: reviewed.url },
    }),
    step("seeds", seeds, botanist, "A packet says when to sow.", {
      after: [{ step: "backup", until: "merged" }],
      state: {
        kind: "stopped",
        reason: "Choose a Claude account that is signed in.",
      },
      stateAt: ago(125),
    }),
    ...(
      [
        ["harvest", harvest, weighed, "Some people sell what they grow."],
        ["soil", soil, dug, "A wrong soil is a common mistake."],
        ["shed", shed, listed, "It is small and useful."],
      ] as const
    ).map(([key, task, { number, url }, reason]) =>
      step(key, task, gardener, reason, {
        after: [{ step: "backup", until: "merged" }],
        state: { kind: "review" },
        finished: true,
        pull: { number, url },
      }),
    ),
  ]),
  roadmap(
    "recipes",
    90,
    { kind: "running", at: ago(80) },
    [
      step(
        "words",
        words,
        cook,
        "The other steps show what it finds.",
        merged(106, words),
      ),
      step("filters", filters, swift, "It shows the times in large letters.", {
        after: [{ step: "words", until: "merged" }],
        afterPlans: [{ plan: speed, step: "letters", until: "merged" }],
        files: ["src/search"],
      }),
      step("history", history, cook, "It is small and useful.", {
        after: [{ step: "filters", until: "merged" }],
        files: ["src/search/history.ts"],
      }),
    ],
    { name: "Search" },
  ),
  roadmap(
    "recipes",
    30,
    { kind: "proposed" },
    [
      step("login", login, cook, "The second step needs to know who asks.", {
        files: ["src/account", "src/styles/form.css"],
      }),
      step("sync", sync, swift, "Many people cook with a tablet.", {
        after: [{ step: "login", until: "merged" }],
      }),
    ],
    { name: "Accounts" },
  ),
];

export const stepOf = (key: string) =>
  roadmaps
    .find((r) => r.projectId === project.id)!
    .steps.find((s) => s.key === key)!;

const workers = (
  [
    [stepOf("photo"), photo, gardener, "done", 25, opened],
    [stepOf("weather"), weather, botanist, "running", 3, undefined],
    [stepOf("space"), space, gardener, "done", 14, undefined],
  ] as const
).map(([{ launchId, botId }, { id, title }, bot, status, minutes, pr]) => ({
  agent: {
    id: "demo-" + launchId,
    ...{ orchestrator: "paseo", canStop: true, canOpen: false, launchId },
    title: agentName({ taskId: id, bot, profile: "auto" }),
    ...{ provider: "claude", account: "claude", status },
    workspace: { id: launchId, name: title },
    taskId: id,
    taskLinks: [{ taskId: id, via: "agent" }],
    ...(pr && {
      branch: pr.branch,
      ...{ prNumber: pr.number, prRepository: repository, prVia: "branch" },
      branchPRs: [pr.url],
    }),
    updatedAt: ago(minutes),
  } satisfies Agent as Agent,
  assignment: {
    ...{ requestId: launchId, projectId: project.id, botId, taskId: id },
    ...{ workspaceId: launchId, agentId: "demo-" + launchId, profile: "auto" },
    ...{ orchestrator: "paseo", provider: "claude", status: "started" },
    // Without `planned`, so that it takes no place from the samples of the limits.
    createdAt: ago(minutes + 40),
  } satisfies Assignment as Assignment,
}));

export const agents: Agent[] = [
  ...workers.map((w) => w.agent),
  ...talks.map(([projectId, folder], i): Agent => ({
    id: "demo-lead-" + projectId,
    ...{ orchestrator: "paseo", canStop: true, canOpen: false },
    title: chatName(leads[i]),
    workspace: { id: folder, name: "Main checkout" },
    ...{ provider: "claude", account: "claude", status: "idle" },
    updatedAt: ago([12, 200, 400][i]),
  })),
];

// What the bot of one task understood, before it wrote its code.
export const goals: ShownGoal[] = [
  {
    ...{ id: stepOf("weather").launchId!, projectId: project.id },
    ...{ taskId: weather.id, corrections: [], open: true },
    goals: [
      {
        at: ago(38),
        goal: "The page of the garden shows if it rains today in the town that the reader chose.",
        excluded: "The reminders do not change. Rain moves none of them yet.",
        check:
          "I choose a town in the test, and the page shows the rain that the service gave for it.",
      },
    ],
  },
];

export const assignments = workers.map((w) => w.assignment);
