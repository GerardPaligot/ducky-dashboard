import { type WorktreePlace } from "../../shared/schema/worktrees.ts";
import { taskFromPath } from "../../shared/tasks.ts";
import { type pages } from "../pages/index.ts";
import type * as dialogs from "../panels/index.ts";
import { type Popup } from "./popup.ts";
import { type Entry } from "./work.ts";

export type Page = (typeof pages)[number]["name"];

export type Open = (entry: Entry) => void;

type Dialogs = typeof dialogs;

type PropsOf<Dialog> = Dialog extends Popup<infer Props> ? Props : never;

// A dialog on screen: its name in `panels/index.ts` and what it shows.
export type Overlay = {
  [Kind in keyof Dialogs]: { kind: Kind } & PropsOf<Dialogs[Kind]>;
}[keyof Dialogs];

// Brings the list of what needs the owner into view, on the page of a project.
export const attentionSpot = "attention";

export const pageHash = (name: Page) =>
  "#" + name.toLowerCase().replaceAll(" ", "-");

// The tabs of a project that have an address.
export type ProjectTab = "Workflow" | "Worktrees";

export function projectRoute(): {
  projectId?: string;
  taskId?: string;
  tab?: ProjectTab;
} {
  const [, projectId, kind, item] =
    location.hash.match(
      /^#projects\/([\w-]+)(?:\/(workflow|worktrees|tasks)(?:\/(.+))?)?$/,
    ) ?? [];
  if (kind === "worktrees") return { projectId, tab: "Worktrees" };
  if (kind === "workflow" && !item) return { projectId, tab: "Workflow" };
  if (!kind) return { projectId };
  const taskId =
    kind === "tasks" && item && !item.includes("/")
      ? taskFromPath(item)
      : undefined;
  return taskId ? { projectId, taskId } : {};
}

// A project, or one of its tasks, or its tab Workflow.
export const projectHash = (
  projectId: string,
  { taskId, workflow }: { taskId?: string; workflow?: boolean } = {},
) =>
  "#projects/" +
  projectId +
  (taskId
    ? "/tasks/" + encodeURIComponent(taskId)
    : workflow
      ? "/workflow"
      : "");

const github = "https://github.com/";

// The task or the pull request whose worktrees are on screen, on the page Worktrees or in
// the tab of a project. Without one, the list has all of them.
export function worktreeRoute(): Omit<WorktreePlace, "projectId"> {
  const [, kind, item] =
    location.hash.match(
      /^#(?:projects\/[^/]+\/)?worktrees\/(task|pull)\/(.+)$/,
    ) ?? [];
  if (kind === "task")
    return { taskId: item.includes("/") ? undefined : taskFromPath(item) };
  const [, repository, number] =
    item?.match(/^([\w.-]+\/[\w.-]+)\/(\d+)$/) ?? [];
  return repository
    ? { pull: `${github}${repository}/pull/${number}`.toLowerCase() }
    : {};
}

export const worktreeHash = ({ projectId, taskId, pull }: WorktreePlace) =>
  (projectId ? projectHash(projectId) + "/" : "#") +
  "worktrees" +
  (taskId ? "/task/" + encodeURIComponent(taskId) : "") +
  (pull ? "/pull/" + pull.slice(github.length).replace("/pull/", "/") : "");

// A notification names its card here.
export function openFromHash() {
  const item = location.hash.match(/^#open\/(.+)$/)?.[1];
  try {
    return item && { item: decodeURIComponent(item), at: Date.now() };
  } catch {
    return;
  }
}
