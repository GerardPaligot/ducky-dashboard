import { chiefOfStaff, leadJob } from "../../../shared/chat.ts";
import { agentName, chatName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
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

// A plan to approve in Browser, one that needs the owner in Recipes, and one that runs in
// a project of its own.
const repository = "example/plants";

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/plants",
  name: "Plants",
  repository,
  workspaceCount: 1,
  canStart: false,
  workspaces: [{ id: "ws-7", name: "Main" }],
};

export const project: DuckyProject = {
  id: "plants",
  sourceId: source.id,
  workspaceId: "ws-7",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "plants",
  repository,
};

const claude = {
  orchestrator: "paseo",
  account: "claude",
  provider: "claude",
} as const;

const bot = (sourceId: string, name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId, name, picture: "bird", job: "auto", settings: claude },
  ...{ instructions: "", comments: false },
  ...more,
});

const lead = (sourceId: string) =>
  bot(sourceId, chiefOfStaff.name, {
    ...chiefOfStaff,
    picture: "dog",
    job: leadJob,
  });

const leads = [android, recipes.source.id, source.id].map(lead);
export const [, , chief] = leads;
export const gardener = bot(source.id, "Gardener", { picture: "worm" });
const botanist = bot(source.id, "Botanist", { picture: "snail" });

export const bots = [...leads, gardener, botanist];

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

const [water, photo, weather, rain, timeline] = [
  task(81, "Remind me to water a plant", "plants", { completed: true }),
  task(82, "Add a photo to a plant", "plants"),
  task(83, "Read the weather of my town", "plants"),
  task(84, "Skip the watering when it rains", "plants"),
  task(85, "Show the photos of a plant in order", "plants"),
];
const amounts = task(90, "List the amounts in a table", "recipes");
const large = task(91, "Show the steps in large letters", "recipes");

export const tasks = [water, photo, weather, rain, timeline, amounts, large];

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

const merged = pullOf(65, water);
const opened = pullOf(66, photo);

export const prs = [opened];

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

const [implementer, second] = team;
const [cook] = recipes.bots;
const swift = recipes.bots.find((b) => b.name === "Swift")!;
const [, , stopped, , shared] = recipes.workflows.runs;
const started = (id: string) => recipes.tasks.find((t) => t.id === id)!;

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
  roadmap("recipes", 200, { kind: "running", at: ago(190) }, [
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
      state: {
        kind: "stopped",
        reason: "Choose a Claude account that is signed in.",
      },
    }),
    step("letters", large, cook, "It shows the table of the step before it.", {
      after: [{ step: "amounts", until: "merged" }],
    }),
  ]),
  roadmap("plants", 400, { kind: "running", at: ago(380) }, [
    step("water", water, gardener, "Everything else builds on it.", {
      state: { kind: "done" },
      finished: true,
      pull: { number: merged.number, url: merged.url },
    }),
    step("photo", photo, gardener, "The timeline needs photos.", {
      after: [{ step: "water", until: "merged" }],
      state: { kind: "ready" },
      finished: true,
      pull: { number: opened.number, url: opened.url },
    }),
    step("weather", weather, botanist, "The rain rule needs the weather.", {
      after: [{ step: "water", until: "merged" }],
      state: { kind: "working" },
    }),
    step("rain", rain, botanist, "It uses the reminders and the weather.", {
      direction: "Ask nothing when there is no network. Water as usual.",
      after: [{ step: "weather", until: "merged" }],
    }),
    step("timeline", timeline, gardener, "It shows what the photos are for.", {
      after: [{ step: "photo", until: "merged" }],
    }),
  ]),
];

const [, photoStep, weatherStep] = roadmaps[2].steps;

const workers = (
  [
    [photoStep, photo, gardener, "done", 25, opened],
    [weatherStep, weather, botanist, "running", 3, undefined],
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

export const assignments = workers.map((w) => w.assignment);
