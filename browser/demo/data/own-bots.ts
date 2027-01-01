import { type Bot } from "../../../shared/schema/bots.ts";
import {
  type OwnStart,
  type OwnTrial,
  type ProjectSkill,
} from "../../../shared/schema/own-bots.ts";
import { ago, days } from "./basics.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { project, tasks as listed, writer } from "./splits.ts";

// A bot that reads the new tasks of Letters. One start waits for the owner.
const chief: Bot = {
  ...writer,
  ...{ id: crypto.randomUUID(), name: "Postmaster", picture: "dog" },
  kind: "chief",
};

export const sorter: Bot = {
  ...writer,
  ...{ id: crypto.randomUUID(), name: "Sorter", picture: "shrimp" },
  kind: "own-job",
  instructions:
    "Read the task. Say which part of the app it is about, and what is missing in its text.",
  job: {
    when: "When a new task has no clear goal.",
    ...{ on: "task", writes: false, asks: true, perDay: 5 },
  },
};

export const bots = [chief, sorter];

const [first, second] = listed.filter((t) => !t.parentId && !t.completed);

const closed: Task = {
  ...first,
  ...{ id: `${project.repository}#40`, title: "Print a letter" },
  completed: true,
};

export const tasks = [closed];

type Shown = Omit<OwnStart, "request">;

export const startOf = (more: Partial<Shown> = {}): Shown => ({
  ...{ id: crypto.randomUUID(), projectId: project.id, botId: sorter.id },
  ...{ on: "project", by: "chief", why: "You started it.", events: [] },
  ...{ causes: [sorter.id], createdAt: ago(0) },
  state: { kind: "working" },
  ...more,
});

export const starts: Shown[] = [
  startOf({
    ...{ on: "task:" + first.id, createdAt: ago(12), events: [3] },
    ...{ why: "The new task names no goal.", state: { kind: "asks" } },
  }),
  startOf({
    ...{ on: "task:" + second.id, createdAt: ago(190), events: [2] },
    ...{ startedAt: ago(189), why: "Its text has only a title." },
    state: { kind: "over", at: ago(180) },
  }),
  startOf({
    ...{ on: "task:" + closed.id, createdAt: days(2), by: "you" },
    ...{ startedAt: days(2), state: { kind: "over", at: days(2) } },
  }),
];

export const refusals = [
  { at: ago(75), why: "The new task says what it wants and how to see it." },
  { at: days(1), why: "A closed task is not a new one." },
];

export const skills: ProjectSkill[] = [
  { name: "check-translations", schedule: "When a pull request was merged." },
  { name: "sort-tasks", schedule: "When a task is new or closed." },
];

// What the Chief of Staff of the demo reads for every sentence.
// The first one is from a script, so it is about the whole project.
export const events: OwnTrial["events"] = [
  { id: 1, at: ago(300), kind: "script", title: "deploy.failed" },
  {
    id: 2,
    at: ago(191),
    kind: "task-new",
    task: second.id,
    title: second.title,
  },
  { id: 3, at: ago(13), kind: "task-new", task: first.id, title: first.title },
];
