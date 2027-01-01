import { z } from "zod";
import {
  agentServices,
  codeServices,
  taskServices,
} from "../../services/index.ts";
import { type Way } from "../../services/ways.ts";
import { activity } from "./activity.ts";
import { agent } from "./agents.ts";
import { text } from "./basics.ts";
import { bot, suggestion } from "./bots.ts";
import { shownName } from "./branches.ts";
import { chat } from "./chats.ts";
import { shownCheckout, shownComputer } from "./computers.ts";
import { shownCompletion } from "./completions.ts";
import { shownGoal } from "./goals.ts";
import { fix } from "./conflicts.ts";
import { shownDesign } from "./designs.ts";
import { finding } from "./findings.ts";
import { shownGarden } from "./garden.ts";
import { savedHarness } from "./harness.ts";
import { health } from "./health.ts";
import { held } from "./held.ts";
import { assignment } from "./launch.ts";
import { compassHead } from "./compass.ts";
import { shownLessons } from "./lessons.ts";
import { limits } from "./limits.ts";
import { shownOutside } from "./outside.ts";
import { shownOwnBots } from "./own-bots.ts";
import { overlaps } from "./overlaps.ts";
import { plan } from "./plans.ts";
import {
  linkedProject,
  sourceProject,
  unavailableProject,
} from "./projects.ts";
import { pointsLeft } from "./points.ts";
import { publication } from "./publish.ts";
import { pr } from "./pulls.ts";
import { shownTaskEnd } from "./task-ends.ts";
import { task } from "./tasks.ts";
import { following, team } from "./team.ts";
import { shownSplit } from "./splits.ts";
import { shownRoadmap } from "./roadmaps.ts";
import { screenshots } from "./screenshots.ts";
import { refusal } from "./refusals.ts";
import { stepTimes } from "./step-times.ts";
import { shownTalk } from "./talks.ts";
import { orchestratorId, type OrchestratorId } from "./tools.ts";
import { shownWorkflows } from "./workflows.ts";

// Why something could not be read, by what it is about.
type Problems = Partial<Record<string, string>>;

// The page shows them in this order.
const errors: z.ZodType<Problems> = z.object(
  Object.fromEntries(
    [
      ...agentServices().map((s) => s.id),
      ...taskServices().map((s) => s.errors),
      // The pull requests.
      ...codeServices().map((s) => s.errors),
      // The lists were read, but not whose pull requests they hold.
      ...codeServices().map((s) => s.account),
      // The robot comments. The lists of pull requests are complete without them.
      "findings",
      // The checks of a default branch, when Ducky never read them.
      "health",
      ...["screenshots", "backup"],
    ].map((place) => [place, text.optional()]),
  ),
);

const way: z.ZodType<Way> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("public") }),
  z.object({ kind: z.literal("launcher"), skill: text }),
  z.object({ kind: z.literal("unknown") }),
]);

// One line for each field, in alphabetical order.
export const snapshot = z.object({
  activity: z.array(activity).optional(),
  agents: z.array(agent),
  assignments: z.array(assignment).optional(),
  // The bots of every project, also the deleted ones. Only the overview has them.
  bots: z.array(bot).optional(),
  // What the computer of Ducky has no way to show. Absent on a Mac. Only the overview has it.
  cannotShow: z
    .object({
      folder: z.literal(true).optional(),
      // The agent tools here without a window.
      tools: z.array(orchestratorId).optional(),
    })
    .optional(),
  // One at most for each teammate in each project. Only the overview has them.
  chats: z.array(chat).optional(),
  // The principles and the goals of each project, without a text. Only the overview has them.
  compass: z.array(compassHead).optional(),
  // How each task without a pull request ended. Only the overview has them.
  completions: z.array(shownCompletion).optional(),
  // Where the projects are on other computers. Absent when there is none.
  checkouts: z.array(shownCheckout).optional(),
  // The other computers of the owner that are on. Absent when there is none.
  computers: z.array(shownComputer).optional(),
  csrf: text.optional(),
  // The latest one of each task. Only the overview has them.
  designs: z.array(shownDesign).optional(),
  errors,
  // Only the overview has them. One at most for each pull request.
  findings: z.array(finding).optional(),
  // One at most for each pull request.
  fixes: z.array(fix).optional(),
  // The checkouts that follow a team, each with its team. Only the overview has them.
  follows: z.array(following).optional(),
  // The places whose owner keeps the earlier names of the bots. Only the overview has them.
  keptNames: z.array(text).optional(),
  // What the Gardener found. Only the overview has it.
  garden: shownGarden.optional(),
  // What the bots that write code understood of their tasks. Only the overview has them.
  goals: z.array(shownGoal).optional(),
  // What the bots of a team or of a project start with. Only the overview has them.
  harnesses: z.array(savedHarness).optional(),
  // One for each repository of a linked project that the code service answered about.
  // Only the overview has them.
  health: z.array(health).optional(),
  // One for each linked project. Only the overview has them.
  held: z.array(held).optional(),
  // What was learned from the reviews. Only the overview has it.
  lessons: shownLessons.optional(),
  // The bots of a review or a final check whose model is the one of this Implementer.
  sameModel: z.array(z.object({ botId: z.uuid(), as: z.uuid() })).optional(),
  // Only the overview has them.
  limits: limits.optional(),
  // The agent tools that are not installed on the computer of Ducky. Only the overview has them.
  notHere: z.array(orchestratorId).optional(),
  // The texts from outside that the owner confirmed, and what waits for that. Only the
  // overview has them.
  outside: shownOutside.optional(),
  // Only the overview has them. Absent until the first comparison.
  overlaps: overlaps.optional(),
  // What waits of the bots with a job of the owner. Only the overview has it.
  ownBots: shownOwnBots.optional(),
  plans: z
    .object({
      paused: z.boolean(),
      // Why Ducky paused them itself. Absent when the owner did.
      reason: text.optional(),
      list: z.array(plan),
    })
    .optional(),
  // The branches with another name on the code service, or whose names were refused.
  names: z.array(shownName).optional(),
  projects: z.array(linkedProject).optional(),
  prs: z.array(pr),
  // When the pull requests of a project were read. Only when this is long ago, because
  // Ducky reads a project where nothing happens less often.
  pullsReadAt: text.optional(),
  // The latest request of each agent that is not done.
  publications: z.array(publication).optional(),
  // Those that the owner did not see. Only the overview has them, and only when there is one.
  refusals: z.array(refusal).optional(),
  // The plans of the leads. Only the overview has them.
  roadmaps: z.array(shownRoadmap).optional(),
  // One at most for each pull request. Only the overview has them.
  screenshots: z.array(screenshots).optional(),
  sources: z.array(sourceProject).optional(),
  // The version of `/api/known`. Only the overview has it.
  known: text.optional(),
  // The state of the request for the reviews asked from the owner.
  reviews: z
    .object({
      readAt: text.optional(),
      problem: text.optional(),
      // There are more than the page shows.
      more: z.literal(true).optional(),
    })
    .optional(),
  // The tasks that are split into sub tasks. Only the overview has them.
  splits: z.array(shownSplit).optional(),
  // The IDs of the starred projects. One can be unavailable. Only the overview has them.
  starred: z.array(text).optional(),
  // What a new bot starts with. Only the overview has them.
  suggestions: z.array(suggestion).optional(),
  // What the owner has left at each service that counts it. Only the overview has them.
  points: z.array(pointsLeft).optional(),
  // How old this result is, in milliseconds, and whether a new one is on its way.
  refresh: z
    .object({
      age: z.number(),
      running: z.boolean(),
      // A random ID of this run of the server. Not the page token.
      run: z.string().optional(),
      // When the build of this answer started. It never goes back within one run.
      startedAt: z.number().optional(),
      // The answer is from before the restart.
      checking: z.literal(true).optional(),
      // What did not answer in time after a click on Refresh.
      unanswered: z.array(text).optional(),
    })
    .optional(),
  // The last one of each task. Only the overview has them.
  talks: z.array(shownTalk).optional(),
  // Those that are not over. Only the overview has them.
  taskEnds: z.array(shownTaskEnd).optional(),
  // The open tasks of the owner in each list of a linked project. One that this
  // refresh could not read completely is missing.
  taskLists: z.record(text, z.array(text)).optional(),
  tasks: z.array(task),
  // Only the overview has them. Their bots and workflows are with those of the projects.
  teams: z.array(team).optional(),
  // Only the overview has them.
  times: stepTimes.optional(),
  // The linked projects that are not in `projects`.
  unavailable: z.array(unavailableProject).optional(),
  // How Ducky asks each service that can have a launcher, by its folder. Only the overview has
  // them.
  ways: z.record(text, way).optional(),
  // The names of the tools, by orchestrator and by ID. Only the overview has them.
  toolNames: z.record(text, z.record(text, text)).optional(),
  // Those that the owner saved, and those of the tasks. Only the overview has them.
  workflows: shownWorkflows.optional(),
});

// What a start shows in its place until its agent is in the lists.
export type Start = {
  title: string;
  projectId?: string;
  taskId?: string;
  botId?: string;
  orchestrator: OrchestratorId;
  provider: string;
};

// What the page lays over an answer that is older than a click. No server sends it.
export type ShownClick = {
  id: string;
  // The keys of `key(entry)` that show it.
  on: string[];
  label: string;
  tone: "running" | "passed";
  start?: Start;
};

export type Snapshot = z.infer<typeof snapshot> & {
  clicks?: ShownClick[];
  // The number of the request of the page that brought it. No server sends it either.
  asked?: number;
};
