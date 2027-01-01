import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { activity } from "./data/activity.ts";
import { ago } from "./data/basics.ts";
import { agents } from "./data/agents.ts";
import * as blocked from "./data/blocked.ts";
import { bots, suggestions } from "./data/bots.ts";
import * as checked from "./data/checks.ts";
import * as early from "./data/early-start.ts";
import * as stacked from "./data/early-stack.ts";
import * as ended from "./data/completions.ts";
import * as going from "./data/in-review.ts";
import * as long from "./data/long-steps.ts";
import { health } from "./data/health.ts";
import { assignments } from "./data/launches.ts";
import * as merged from "./data/merges.ts";
import * as largest from "./data/largest.ts";
import * as planned from "./data/planned.ts";
import { plans } from "./data/plans.ts";
import * as limited from "./data/quotas.ts";
import { projects, sources } from "./data/projects.ts";
import { prs } from "./data/pulls.ts";
import { screenshots } from "./data/screenshots.ts";
import { tasks } from "./data/tasks.ts";
import * as judged from "./data/results.ts";
import { followed } from "./data/learned-rules.ts";
import * as learned from "./data/lessons.ts";
import * as looked from "./data/garden.ts";
import * as alone from "./data/alone.ts";
import * as team from "./data/team.ts";
import * as second from "./data/second-team.ts";
import { agents as conversations } from "./data/chats.ts";
import * as drawn from "./data/designs.ts";
import * as songs from "./data/reviews.ts";
import * as letters from "./data/splits.ts";
import * as written from "./data/outside.ts";
import * as distant from "./data/computers.ts";
import * as owned from "./data/own-bots.ts";
import { refusals } from "./data/refusals.ts";
import * as parted from "./data/parts.ts";
import * as plants from "./data/roadmaps.ts";
import * as added from "./data/tools.ts";
import * as own from "./data/task-commands.ts";
import * as recipes from "./data/workflows.ts";

// What the demo knows, until the page is loaded again.
let data = team.withFollowers({
  activity: [
    ...activity,
    ...blocked.activity,
    ...checked.activity,
    ...ended.activity,
    ...limited.activity,
    ...added.activity,
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  agents: [
    ...agents,
    ...recipes.agents,
    ...drawn.agents,
    ...planned.agents,
    ...plants.agents,
    ...checked.agents,
    ...going.agents,
    ...long.agents,
    ...early.agents,
    ...ended.agents,
    ...largest.agents,
    ...limited.agents,
    ...added.agents,
    ...songs.agents,
    ...letters.agents,
    ...stacked.agents,
    ...parted.agents,
    ...alone.agents,
    ...conversations,
    ...distant.agents,
  ],
  assignments: [
    ...assignments,
    ...recipes.assignments,
    ...drawn.assignments,
    ...planned.assignments,
    ...plants.assignments,
    ...checked.assignments,
    ...going.assignments,
    ...long.assignments,
    ...early.assignments,
    ...ended.assignments,
    ...largest.assignments,
    ...limited.assignments,
    ...added.assignments,
    ...songs.assignments,
    ...letters.assignments,
    ...stacked.assignments,
    ...parted.assignments,
    ...alone.assignments,
    ...distant.assignments,
  ],
  bots: [
    ...bots,
    ...recipes.bots,
    ...plants.bots,
    ...checked.bots,
    ...largest.bots,
    ...judged.bots,
    ...learned.bots,
    ...looked.bots,
    ...team.bots,
    ...second.bots,
    ...songs.bots,
    ...letters.bots,
    ...owned.bots,
    ...parted.bots,
    ...alone.bots,
    ...added.bots,
    ...distant.bots,
  ],
  checkouts: distant.checkouts,
  completions: ended.completions,
  computers: distant.computers,
  errors: {},
  garden: { looks: [looked.look], cleanups: looked.cleanups, starts: [] },
  goals: plants.goals,
  health,
  lessons: { list: learned.lessons, weekly: [], followed },
  limits: {
    ...recipes.limits,
    projects: [...recipes.limits.projects, team.limits],
  },
  outside: { confirmed: [], asked: [] },
  plans: {
    ...plans!,
    list: [
      ...plans!.list,
      ...planned.plans,
      ...limited.plans,
      ...added.plans,
      ...distant.plans,
    ],
  },
  points: [
    {
      ...{ service: "GitHub", level: "normal", left: 3850, limit: 5000 },
      ...{ until: ago(-35), used: 240 },
    },
  ],
  projects: [
    ...projects,
    ...[
      recipes.project,
      plants.project,
      songs.project,
      letters.project,
      team.project,
      second.project,
      alone.project,
      own.project,
      distant.project,
    ],
  ],
  prs: [
    ...prs,
    ...recipes.prs,
    ...planned.prs,
    ...plants.prs,
    ...checked.prs,
    ...largest.prs,
    ...limited.prs,
    ...songs.prs,
    ...stacked.prs,
    ...parted.prs,
  ],
  refusals,
  roadmaps: plants.roadmaps,
  screenshots,
  sources: [
    ...sources,
    ...[
      recipes.source,
      plants.source,
      songs.source,
      letters.source,
      team.source,
      second.source,
      alone.source,
      own.source,
      distant.source,
    ],
  ],
  splits: letters.splits,
  starred: ["notes"],
  suggestions,
  harnesses: added.harnesses,
  teams: team.teams,
  taskEnds: [own.end],
  tasks: [
    ...tasks,
    ...recipes.tasks,
    written.task,
    ...planned.tasks,
    ...plants.tasks,
    ...checked.tasks,
    ...ended.tasks,
    ...largest.tasks,
    ...limited.tasks,
    ...added.tasks,
    ...songs.tasks,
    ...letters.tasks,
    ...owned.tasks,
    ...stacked.tasks,
    ...parted.tasks,
    ...alone.tasks,
    ...own.tasks,
    ...merged.tasks,
    ...distant.tasks,
  ],
  toolNames: added.toolNames,
  workflows: {
    saved: [
      ...recipes.workflows.saved,
      ...[
        checked.workflow,
        team.workflow,
        second.workflow,
        songs.workflow,
        letters.workflow,
        alone.workflow,
      ],
    ],
    places: [songs.place, checked.place],
    stacking: stacked.stacking,
    runs: [
      ...recipes.workflows.runs,
      drawn.run,
      ...blocked.runs,
      ...checked.runs,
      going.run,
      ...long.runs,
      early.run,
      largest.run,
      ...limited.runs,
      ...songs.runs,
      ...stacked.runs,
      parted.run,
      alone.run,
    ],
    answering: [blocked.answering],
    // Its design that waits says until when the owner has the time.
    approving: [{ sourceId: recipes.source.id, by: "later" }],
    merging: [checked.merging],
    rules: [...(recipes.workflows.rules ?? []), ...team.rules],
  },
});

let reread = () => {};

// The demo also changes when nobody asked, such as when an agent finishes.
export const onChange = (callback: () => void) => {
  reread = callback;
};

export const changed = () => reread();

export const read = () => data;

export function change(next: (old: Snapshot) => Snapshot) {
  data = next(data);
  changed();
}
