import { type LineId } from "./state/stage-line.ts";

// The tabs of a project, by their name in its address. The board has a button of its own.
export const projectTabs = [
  "overview",
  "tasks",
  "team",
  "workflow",
  "results",
  "code",
  "board",
] as const;

export type ProjectTab = (typeof projectTabs)[number];

export type Place = { taskId?: string; line?: LineId; tab?: ProjectTab };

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
