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

export const pageHash = (name: Page) =>
  "#" + name.toLowerCase().replaceAll(" ", "-");

// The tabs of a project, by their name in its address. The board has a button of its own.
const projectTabs = [
  "overview",
  "tasks",
  "team",
  "workflow",
  "results",
  "code",
  "crashes",
  "board",
] as const;

export type ProjectTab = (typeof projectTabs)[number];

const projectAddress = new RegExp(
  `^#projects/([a-zA-Z0-9_-]+)(?:/(${projectTabs.join("|")}))?(?:/tasks/([^/]+))?$`,
);

// The project on screen, its tab and the task over it.
export function projectRoute(): {
  projectId?: string;
  taskId?: string;
  tab: ProjectTab;
} {
  // The tab Code can have only the worktrees of a task or a pull request.
  const address = location.hash.replace(
    /^(#projects\/[^/]+\/code)\/worktrees\/.+$/,
    "$1",
  );
  const [, projectId, tab, task] = address.match(projectAddress) ?? [];
  const taskId = task ? taskFromPath(task) : undefined;
  return task && !taskId
    ? { tab: "overview" }
    : { projectId, taskId, tab: (tab as ProjectTab) ?? "overview" };
}

// A project, one of its tabs, or a task over that tab.
export const projectHash = (
  projectId: string,
  { taskId, tab = "overview" }: { taskId?: string; tab?: ProjectTab } = {},
) =>
  "#projects/" +
  projectId +
  (tab === "overview" ? "" : "/" + tab) +
  (taskId ? "/tasks/" + encodeURIComponent(taskId) : "");

// A task over the tab on screen, if its project is there.
export function taskHash(projectId: string, taskId: string) {
  const here = projectRoute();
  const tab = here.projectId === projectId ? here.tab : undefined;
  return projectHash(projectId, { taskId, tab });
}

const github = "https://github.com/";

// The task or the pull request whose worktrees are on screen, on the page Worktrees or in
// the tab Code of a project. Without one, the list has all of them.
export function worktreeRoute(): Omit<WorktreePlace, "projectId"> {
  const [, kind, item] =
    location.hash.match(
      /^#(?:projects\/[^/]+\/code\/)?worktrees\/(task|pull)\/(.+)$/,
    ) ?? [];
  if (kind === "task")
    return { taskId: item.includes("/") ? undefined : taskFromPath(item) };
  const [, repository, number] =
    item?.match(/^([\w.-]+\/[\w.-]+)\/(\d+)$/) ?? [];
  return repository
    ? { pull: `${github}${repository}/pull/${number}`.toLowerCase() }
    : {};
}

export function worktreeHash({ projectId, taskId, pull }: WorktreePlace) {
  const item =
    (taskId ? "/task/" + encodeURIComponent(taskId) : "") +
    (pull ? "/pull/" + pull.slice(github.length).replace("/pull/", "/") : "");
  if (!projectId) return "#worktrees" + item;
  return (
    projectHash(projectId, { tab: "code" }) + (item && "/worktrees" + item)
  );
}

// A notification names its card here.
export function openFromHash() {
  const item = location.hash.match(/^#open\/(.+)$/)?.[1];
  try {
    return item && { item: decodeURIComponent(item), at: Date.now() };
  } catch {
    return;
  }
}
