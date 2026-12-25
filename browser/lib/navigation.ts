import { type Draft } from "../components/AgentActions.tsx";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type UpdateRequest } from "../../shared/schema/updates.ts";
import { type Worktree } from "../../shared/schema/worktrees.ts";
import { taskFromPath } from "../../shared/tasks.ts";
import { type Entry } from "./work.ts";

export const pages = [
  "Overview",
  "Attention",
  "Projects",
  "My tasks",
  "Pull requests",
  "Reviews",
  "Worktrees",
  "Crashes",
  "ANRs",
  "Settings",
] as const;

export type Page = (typeof pages)[number];

export type Open = (entry: Entry) => void;

export type Overlay =
  // Kept with the form so a failed poll cannot unmount it and discard its launch ID.
  | (Draft & { project?: DuckyProject })
  // `started` is the agent whose missing opponent this starts.
  | { kind: "pair"; project: DuckyProject; task: Task; started?: Assignment }
  | { kind: "compare"; project: DuckyProject; task: Task }
  | { kind: "inspect"; entry: Entry }
  | { kind: "search" }
  | { kind: "start"; entry?: Entry }
  | { kind: "stop"; agent: Agent }
  // The list that the owner read, even if a new check changes it.
  | { kind: "worktrees"; worktrees: Worktree[] }
  // `source` is the panel to return to.
  | { kind: "publish"; agent: Agent; source?: Entry }
  | { kind: "version"; type: UpdateRequest["type"] };

export function projectRoute() {
  const [, projectId, task] =
    location.hash.match(/^#projects\/([a-zA-Z0-9_-]+)(?:\/tasks\/([^/]+))?$/) ??
    [];
  const taskId = task ? taskFromPath(task) : undefined;
  return task && !taskId ? {} : { projectId, taskId };
}

export const projectHash = (projectId: string, taskId?: string) =>
  "#projects/" +
  projectId +
  (taskId ? "/tasks/" + encodeURIComponent(taskId) : "");

// A notification names its card here.
export function openFromHash() {
  const item = location.hash.match(/^#open\/(.+)$/)?.[1];
  try {
    return item && { item: decodeURIComponent(item), at: Date.now() };
  } catch {
    return;
  }
}

export function pageFromHash(): Page {
  const name = location.hash.slice(1).split("/")[0];
  return pages.find((p) => p.toLowerCase() === name) ?? "Overview";
}
