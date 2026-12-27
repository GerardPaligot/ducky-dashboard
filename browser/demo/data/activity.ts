import { ago, pullUrl } from "./basics.ts";
import { nameOf } from "./launches.ts";
import { titles } from "./tasks.ts";

export const activity = (
  [
    ["agent-finished", "Agent:demo-review", nameOf("demo-review"), 32],
    ["pr-failed", "example/android#8431", titles[0], 41],
    ["agent-waiting", "Agent:demo-3", "Port privacy controls", 55],
    ["pr-changes", "example/android#8430", titles[1], 64],
    ["pr-merged", "example/android#8402", "Remember the last tab group", 90],
    ["task-added", "Task:1007", titles[7], 120],
  ] as const
).map(([kind, item, title, minutes], i) => ({
  id: i,
  at: ago(minutes),
  kind,
  item,
  title,
  url: kind === "pr-merged" ? pullUrl(8402) : undefined,
}));
