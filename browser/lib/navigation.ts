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

export function projectRoute() {
  const [, projectId, workflow, task] =
    location.hash.match(
      /^#projects\/([a-zA-Z0-9_-]+)(?:\/(workflow)|\/tasks\/([^/]+))?$/,
    ) ?? [];
  const taskId = task ? taskFromPath(task) : undefined;
  return task && !taskId
    ? { workflow: false }
    : { projectId, taskId, workflow: !!workflow };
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

// The task or the pull request whose worktrees are on screen. Without one, the page has
// all of them.
export function worktreeRoute(): WorktreePlace {
  const [, kind, item] =
    location.hash.match(/^#worktrees\/(task|pull)\/(.+)$/) ?? [];
  if (kind === "task")
    return { taskId: item.includes("/") ? undefined : taskFromPath(item) };
  const [, repository, number] =
    item?.match(/^([\w.-]+\/[\w.-]+)\/(\d+)$/) ?? [];
  return repository
    ? { pull: `${github}${repository}/pull/${number}`.toLowerCase() }
    : {};
}

export const worktreeHash = ({ taskId, pull }: WorktreePlace) =>
  "#worktrees" +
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
