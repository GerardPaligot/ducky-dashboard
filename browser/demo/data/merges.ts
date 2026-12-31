import { workId } from "../../../services/none/index.ts";
import {
  type MergedWork,
  type ProblemsOf,
} from "../../../shared/merge-days.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { type WorkCause } from "../../../shared/schema/results.ts";
import { toTask } from "../../../shared/written.ts";
import { project as clock } from "./alone.ts";
import { ago, commitId, days } from "./basics.ts";
import { project as plants, task } from "./roadmaps.ts";

// The merges of the plants over almost a month, beside those that have a cost. Nobody here
// did this work. Nothing is random, so that a proof can count on it.

// How many there were on each day, the latest first.
const perDay = [
  ...[1, 3, 2, 0, 4, 2, 1],
  ...[2, 0, 0, 3, 1, 2, 4],
  ...[0, 1, 3, 1, 0, 2, 2],
  ...[1, 0, 2, 1, 2],
];

// The pull request that landed this many days ago, the first one of its day.
const numbers = new Map<number, number>();

let next = 240;
export const merges: MergedWork[] = perDay.flatMap((count, day) =>
  Array.from({ length: count }, (_, i) => {
    const number = next--;
    if (!i) numbers.set(day, number);
    const at = ago(day * 1440 + 20 + i * 45);
    return {
      ...{ taskId: `${plants.repository}#${2000 + number}`, at },
      pulls: [{ number, at }],
    };
  }),
);

// This task was merged twice, because the first pull request was taken back.
const [first, second] = [250, 251];
const secondAt = ago(3 * 1440 + 90);
merges.push({
  ...{ taskId: `${plants.repository}#2250`, at: secondAt },
  pulls: [
    { number: first, at: ago(9 * 1440 + 60) },
    { number: second, at: secondAt },
  ],
});

// Why some of them had a problem. The owner says the others in Caused by.
export const problems: ProblemsOf = new Map([
  // GitHub took it back, then Git, then the main branch broke.
  [numbers.get(1)!, [{ kind: "reverted", pull: 240 }]],
  [numbers.get(5)!, [{ kind: "reverted", commit: commitId("4be1d27") }]],
  [numbers.get(12)!, [{ kind: "broke", commit: commitId("90c3aa1") }]],
  [
    numbers.get(4)!,
    [
      { kind: "reverted", pull: 236 },
      { kind: "broke", commit: commitId("7d20fe4") },
    ],
  ],
  [first, [{ kind: "reverted", pull: 249 }]],
]);

// Since when Ducky counts them here, so that the chart has days from before.
export const since = days(24);

const work = (n: number, title: string, at: string) => ({
  ...{ id: workId(`a1000000-0000-4000-8000-00000000010${n}`), title, at },
});

// What was finished in the project without a code service.
export const finished = [
  work(1, "Show the seconds", days(5)),
  work(2, "Keep the time after a new start", days(4)),
  work(3, "Choose a color for the hands", days(1)),
];

// Each task of the chart has a title and its screen. The numbers from 1033 are the works of
// the last 30 days in `results.ts`.
const deeds = [
  ...["Sort", "Count", "Print", "Share", "Rename"],
  ...["Group", "Hide", "Copy", "Search", "Export"],
];
const things = [
  ...["the pots", "the herbs", "the trees", "the roses"],
  ...["the seedlings", "the vegetables", "the garden beds"],
];
const numbered = [
  ...Array.from({ length: 25 }, (_, i) => 1057 - i),
  ...merges.map((m) => Number(m.taskId.split("#")[1])),
];
const done = numbered.map((number, i) =>
  task(
    number,
    `${deeds[i % deeds.length]} ${things[i % things.length]}`,
    plants.name,
    { completed: true },
  ),
);

const works = finished.map(({ at, id, title }): Task =>
  toTask({
    ...{ id, title, text: title, doneAt: at },
    ...{ projectId: clock.id, sourceId: clock.sourceId },
  }),
);

export const tasks = [...done, ...works];

export const workCauses: WorkCause[] = [
  {
    ...{ projectId: clock.id, item: { taskId: finished[1].id } },
    ...{ cause: finished[0].id, at: days(4) },
  },
];
