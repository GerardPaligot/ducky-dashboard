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

export const pageHash = (name: Page) =>
  "#" + name.toLowerCase().replaceAll(" ", "-");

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

// The task whose worktrees are on screen. Without one, the page has all of them.
export function worktreeRoute() {
  const task = location.hash.match(/^#worktrees\/task\/([^/]+)$/)?.[1];
  return task ? taskFromPath(task) : undefined;
}

export const worktreeHash = (taskId: string) =>
  "#worktrees/task/" + encodeURIComponent(taskId);

// A notification names its card here.
export function openFromHash() {
  const item = location.hash.match(/^#open\/(.+)$/)?.[1];
  try {
    return item && { item: decodeURIComponent(item), at: Date.now() };
  } catch {
    return;
  }
}
