import { type Refused } from "../../../shared/schema/refusals.ts";
import { bots, project, run, task } from "./alone.ts";
import { ago } from "./basics.ts";

// A bot that wanted to use the commands of the owner.
const tried: [action: string, count: number, first: number, last: number][] = [
  ["pair", 2, 21, 6],
  ["event", 1, 14, 14],
];

export const refusals: Refused[] = tried.map(
  ([action, count, first, last]) => ({
    ...{ agentId: "demo-" + run.id, launch: run.id, botId: bots[0].id },
    ...{ projectId: project.id, taskId: task.id, action, count, seen: 0 },
    ...{ at: ago(first), lastAt: ago(last) },
  }),
);
