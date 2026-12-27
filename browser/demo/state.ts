import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { activity } from "./data/activity.ts";
import { agents } from "./data/agents.ts";
import { bots, suggestions } from "./data/bots.ts";
import { issues } from "./data/issues.ts";
import { assignments } from "./data/launches.ts";
import * as planned from "./data/planned.ts";
import { plans } from "./data/plans.ts";
import { projects, sources } from "./data/projects.ts";
import { prs } from "./data/pulls.ts";
import { tasks } from "./data/tasks.ts";
import { agents as conversations } from "./data/chats.ts";
import * as drawn from "./data/designs.ts";
import * as recipes from "./data/workflows.ts";

// What the demo knows, until the page is loaded again.
let data: Snapshot = {
  activity,
  agents: [
    ...agents,
    ...recipes.agents,
    ...drawn.agents,
    ...planned.agents,
    ...conversations,
  ],
  assignments: [
    ...assignments,
    ...recipes.assignments,
    ...drawn.assignments,
    ...planned.assignments,
  ],
  bots: [...bots, ...recipes.bots],
  errors: {},
  issues,
  limits: recipes.limits,
  plans: { ...plans!, list: [...plans!.list, ...planned.plans] },
  projects: [...projects, recipes.project],
  prs: [...prs, ...recipes.prs, ...planned.prs],
  sources: [...sources, recipes.source],
  suggestions,
  tasks: [...tasks, ...recipes.tasks, ...planned.tasks],
  workflows: {
    ...recipes.workflows,
    runs: [...recipes.workflows.runs, drawn.run],
  },
};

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
