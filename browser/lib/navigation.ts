import { numberOf, pullAt, repositoryOf } from "../../shared/links.ts";
import { codeServices } from "../../services/index.ts";
import { type WorktreePlace } from "../../shared/schema/worktrees.ts";
import { taskFromPath } from "../../shared/tasks.ts";
import { isTeamId, teamId } from "../../shared/schema/team.ts";
import { type pages } from "../pages/index.ts";
import type * as dialogs from "../panels/index.ts";
import { type Popup } from "./popup.ts";
import { type Entry } from "../../shared/state/work.ts";

export type Page = (typeof pages)[number]["name"];

// The lines of the screen of a task, by their name in its address.
const lineIds = [
  "design",
  "decisions",
  "proof",
  "reports",
  "comments",
  "screens",
  "steps",
  "plan",
  "agents",
  "pulls",
  "overlaps",
  "tasks",
  "costs",
  "history",
] as const;

export type LineId = (typeof lineIds)[number];

// `line` is the one of a task to open and to go to.
export type Open = (entry: Entry, line?: LineId) => void;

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
  "board",
] as const;

export type ProjectTab = (typeof projectTabs)[number];

const projectAddress = new RegExp(
  `^#projects/([a-zA-Z0-9_-]+)(?:/(${projectTabs.join("|")}))?(?:/tasks/([^/]+)(?:/([^/]*))?)?$`,
);

// The project on screen, its tab, the task over it and the line to show there. A line that
// Ducky does not know still opens the task.
export function projectRoute(): {
  projectId?: string;
  taskId?: string;
  line?: LineId;
  tab: ProjectTab;
} {
  // The tab Code can have only the worktrees of a task or a pull request.
  const address = location.hash
    .replace(/^(#projects\/[^/]+\/code)\/worktrees\/.+$/, "$1")
    // A tab that is gone. Old links still use it.
    .replace(/^(#projects\/[^/]+)\/crashes(?=\/|$)/, "$1");
  const [, projectId, tab, task, name] = address.match(projectAddress) ?? [];
  const taskId = task ? taskFromPath(task) : undefined;
  return task && !taskId
    ? { tab: "overview" }
    : {
        projectId,
        taskId,
        line: lineIds.find((id) => id === name),
        tab: (tab as ProjectTab) ?? "overview",
      };
}

type Place = { taskId?: string; line?: LineId; tab?: ProjectTab };

// A project, one of its tabs, or a task over that tab, with the line to show there.
export const projectHash = (
  projectId: string,
  { taskId, line, tab = "overview" }: Place = {},
) =>
  "#projects/" +
  projectId +
  (tab === "overview" ? "" : "/" + tab) +
  (taskId ? "/tasks/" + encodeURIComponent(taskId) : "") +
  (taskId && line ? "/" + line : "");

// A task over the tab on screen, if its project is there.
export function taskHash(projectId: string, taskId: string, line?: LineId) {
  const here = projectRoute();
  const tab = here.projectId === projectId ? here.tab : undefined;
  return projectHash(projectId, { taskId, line, tab });
}

export const teamHash = (id: string) => "#teams/" + id;

// The team on screen. The page has a list when it does not know this team.
export function teamRoute(): string | undefined {
  // The address of the page when there was only one team. Old links still use it.
  if (location.hash === "#" + teamId) return teamId;
  const id = location.hash.match(/^#teams\/([^/]+)$/)?.[1];
  return id && isTeamId(id) ? id : undefined;
}

// The task or the pull request whose worktrees are on screen, on the page Worktrees or in
// the tab Code of a project. Without one, the list has all of them.
export function worktreeRoute(): Omit<WorktreePlace, "projectId"> {
  const [, kind, item] =
    location.hash.match(
      /^#(?:projects\/[^/]+\/code\/)?worktrees\/(task|pull)\/(.+)$/,
    ) ?? [];
  if (kind === "task")
    return { taskId: item.includes("/") ? undefined : taskFromPath(item) };
  const [, repository, number] = item?.match(/^(.+)\/(\d+)$/) ?? [];
  return repository && codeServices().some((s) => s.isRepository(repository))
    ? { pull: pullAt(repository, number).toLowerCase() }
    : {};
}

export function worktreeHash({ projectId, taskId, pull }: WorktreePlace) {
  const item =
    (taskId ? "/task/" + encodeURIComponent(taskId) : "") +
    (pull ? `/pull/${repositoryOf(pull)}/${numberOf(pull)}` : "");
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
