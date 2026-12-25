import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { activity } from "./data/activity.ts";
import { agents } from "./data/agents.ts";
import { configurations } from "./data/configurations.ts";
import { issues } from "./data/issues.ts";
import { assignments } from "./data/launches.ts";
import { plans } from "./data/plans.ts";
import { projects, sources } from "./data/projects.ts";
import { prs } from "./data/pulls.ts";
import { tasks } from "./data/tasks.ts";

// What the demo knows, until the page is loaded again.
let data: Snapshot = {
  activity,
  agents,
  assignments,
  configurations,
  errors: {},
  issues,
  plans,
  projects,
  prs,
  sources,
  tasks,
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
