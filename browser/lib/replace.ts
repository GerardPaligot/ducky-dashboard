// Every change of a snapshot that the page keeps. No other file writes one, so that one
// rule decides which state stays. `clicks.ts` lays what the owner did over it.
import { learnedPull, learnedTask } from "../../shared/latest.ts";
import { newerPull, newerTask, remembered } from "../../shared/latest.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { setHarnesses } from "../../shared/harness.ts";
import { client } from "./client.ts";

// The prompts read the snapshot on screen, as the page does. A change of the owner is in it
// before the next read.
setHarnesses(() => client.getQueryData<Snapshot>(["snapshot"]) ?? {});

// Changes the overview that the page has, until the next read.
export function replaceSnapshot(change: (old: Snapshot) => Snapshot) {
  client.setQueryData<Snapshot>(["snapshot"], (old) => old && change(old));
}

// Which answer stays. One that the server built before the one on screen is late.
export function receive(old: Snapshot | undefined, answer: Snapshot) {
  const [before, next] = [old?.refresh, answer.refresh];
  const late =
    before?.run === next?.run &&
    !before?.checking &&
    (next?.startedAt ?? 0) < (before?.startedAt ?? 0);
  return old && late ? old : answer;
}

// The newest state of each task and pull request that an answer had.
const pulls = remembered<PR>();
const tasks = remembered<Task>();
let run: string | undefined;

export function learn(items: {
  prs?: PR[];
  tasks?: Task[];
  refresh?: Snapshot["refresh"];
}) {
  // Another run of the server has its own clock, so nothing from before counts.
  if (items.refresh?.run && items.refresh.run !== run) {
    run = items.refresh.run;
    pulls.clear();
    tasks.clear();
  }
  for (const pr of items.prs ?? []) {
    const key = pr.url.toLowerCase();
    pulls.learn(key, learnedPull(pr, pulls.get(key)));
  }
  for (const task of items.tasks ?? [])
    tasks.learn(task.id, learnedTask(task, tasks.get(task.id)));
}

// A pull request that Ducky merged at this time, by its own clock. No older answer shows it
// again.
export function learnEnd(url: string, at: number) {
  const changedAt = new Date(at).toISOString();
  pulls.learn(url.toLowerCase(), { ended: true, readAt: at, changedAt });
}

const latestPulls = (list: PR[]) =>
  list.flatMap((pr) => newerPull(pr, pulls.get(pr.url.toLowerCase())) ?? []);

const latestTasks = (list: Task[]) =>
  list.map((task) => newerTask(task, tasks.get(task.id)));

// The snapshot with the newest states, also of what only `held` has.
export const withLatest = (data: Snapshot): Snapshot => ({
  ...data,
  prs: latestPulls(data.prs),
  tasks: latestTasks(data.tasks),
  held: data.held?.map((h) => ({
    ...h,
    others: {
      prs: latestPulls(h.others.prs),
      tasks: latestTasks(h.others.tasks),
    },
  })),
});
