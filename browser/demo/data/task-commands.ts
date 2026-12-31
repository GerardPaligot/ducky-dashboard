import { idOf } from "../../../services/mylist/index.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import {
  type Commands,
  type Line,
  type Tried,
} from "../../../shared/schema/task-commands.ts";
import { type ShownTaskEnd } from "../../../shared/schema/task-ends.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { withServices } from "../../../shared/services.ts";
import { ago } from "./basics.ts";
import { work } from "./folders.ts";

// A project whose tasks come from a file, with two commands of the owner. The demo runs no
// command.
const repository = "example/kites";

const list = "b0000000-0000-4000-8000-000000000001";

const program = "node ~/bin/markdown-list.mjs ~/lists/kites.md";

export const commands: Commands = {
  ...{ id: list, name: "Kites", writers: "me", revision: 1 },
  ...{ list: program + " list", done: program + ' done "$1"' },
  confirmedAt: ago(60 * 24 * 3),
};

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/kites",
  name: "Kites",
  repository,
  workspaceCount: 1,
  workspaces: [{ id: "ws-14", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "kites",
  sourceId: source.id,
  workspaceId: "ws-14",
  workspaceName: "Main",
  tasks: { tracker: "mylist", id: list },
  name: commands.name,
  repository,
});

const lines: Line[] = [
  {
    ...{ id: "k1", title: "Show the wind of the next hours", blockedBy: [] },
    ...{ labels: ["weather"], assignee: "Sam" },
  },
  { id: "k2", title: "Draw the lines of two kites", blockedBy: ["k1"] },
  // Its line does not say what blocks it.
  { id: "k3", title: "Add a kite with a long tail", labels: ["idea"] },
  { id: "k4", title: "Count the minutes in the air", blockedBy: [] },
];

export const skipped = {
  count: 1,
  reasons: ["Line 5: `title` is missing."],
};

// What each command of the demo gives.
export const sample: Tried = { tasks: lines, count: lines.length, skipped };

export function tasksOfList({ id: list, name }: Pick<Commands, "id" | "name">) {
  const related = (ids: string[]) => ({
    tasks: lines
      .filter((l) => ids.includes(l.id))
      .map(({ id, title }) => ({
        ...{ id: idOf(list, id), title, url: "", completed: false },
      })),
    unchecked: 0,
  });
  return lines.map(({ assignee, blockedBy, id, labels, title }): Task => ({
    ...{ id: idOf(list, id), title, url: "", labels, assignee },
    ...{ project: name, projects: [{ id: list, name }] },
    relations: blockedBy && {
      blockedBy: related(blockedBy),
      blocking: related(
        lines.filter((l) => l.blockedBy?.includes(id)).map((l) => l.id),
      ),
    },
  }));
}

export const tasks = tasksOfList(commands);

export const end: ShownTaskEnd = {
  id: "b1000000-0000-4000-8000-000000000001",
  ...{ taskId: tasks[3].id, title: tasks[3].title, projectId: project.id },
  ...{ createdAt: ago(12), tries: 1 },
  state: {
    ...{ kind: "failed", at: ago(12) },
    reason: "The file is open in another program.",
  },
};
