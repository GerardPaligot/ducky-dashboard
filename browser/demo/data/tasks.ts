import { type Task } from "../../../shared/schema/tasks.ts";
import { dueIn, notes, pullUrl } from "./basics.ts";
import { asanaProjects } from "./projects.ts";

export const titles = [
  "Fix native input focus after restoring a tab",
  "Improve autofill on multi-step forms",
  "Investigate slow startup on Android 14",
  "Migrate privacy settings to Compose",
  "Add shortcuts to the downloads screen",
  "Refine tab switcher animations",
  "Update tracker blocking rules",
  "Audit background sync retries",
];

// One task that blocks another, seen from both sides.
function block(blocked: Task, blocker: Task) {
  const side = ({ id, title, url, completed }: Task) => ({
    tasks: [{ id, title, url, completed: !!completed }],
    unchecked: 0,
  });
  blocked.relations = { ...unrelated, blockedBy: side(blocker) };
  blocker.relations = { ...unrelated, blocking: side(blocked) };
}

const unrelated = {
  blockedBy: { tasks: [], unchecked: 0 },
  blocking: { tasks: [], unchecked: 0 },
};

export const githubTasks: Task[] = (
  [
    [12, "Sync notes between devices", { due: dueIn(9) }],
    [13, "Resolve edits made offline", { parentId: notes + "#12" }],
    [14, "Export a note as Markdown", { author: "sample-reader" }],
    [9, "Keep the cursor after a sync", { completed: true }],
    [11, "Search inside a note", {}],
    [19, "Search in every note", {}],
    [21, "Paste text without its style", { due: dueIn(1) }],
    [22, "Support headings and lists", {}],
  ] as const
).map(([number, title, more]) => ({
  id: notes + "#" + number,
  title,
  url: "",
  project: "notes",
  projects: [{ id: notes, name: "notes" }],
  relations: unrelated,
  ...more,
}));

block(githubTasks[1], githubTasks[0]);
block(githubTasks[2], githubTasks[7]);

// The last ones are in the linked project, like the first.
const projectAt = (i: number) => asanaProjects[i > 5 ? 0 : i % 4];

export const asanaTasks = titles.map((title, i): Task => ({
  title,
  id: String(1000 + i),
  url: "",
  project: projectAt(i).name,
  projects: [projectAt(i)],
  prUrls: (i === 0 ? [8426] : i === 5 ? [8411] : []).map(pullUrl),
  // One that nobody started is late.
  due: dueIn(i === 6 ? -2 : i),
  relations: unrelated,
}));

// Only the Asana project of the demo has these.
export const shortcuts = [
  "Add a shortcut for new tabs",
  "Let people edit shortcuts",
].map((title, i): Task => ({
  id: String(2000 + i),
  title,
  project: "Browser",
  url: "",
}));

block(asanaTasks[7], asanaTasks[6]);
// Another task that Ducky cannot read.
asanaTasks[7].relations!.blockedBy.unchecked = 1;
block(shortcuts[1], shortcuts[0]);

export const tasks = [...asanaTasks, ...githubTasks];

// Work under the parent task "Privacy improvements".
export const privacySubtasks: Task[] = [
  {
    id: "9010",
    title: "Review system theme colors",
    parentId: "1003",
    completed: true,
    url: "",
  },
  { id: "9011", title: "Verify text contrast", parentId: "9010", url: "" },
];
