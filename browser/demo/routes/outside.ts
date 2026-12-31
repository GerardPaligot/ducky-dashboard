import { linksTask } from "../../../shared/links.ts";
import {
  type ConfirmRequest,
  type OutsideText,
} from "../../../shared/schema/outside.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import * as written from "../data/outside.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";

const { author, body, task } = written;
const digest = "demo-text";

const isConfirmed = (data: Snapshot) =>
  !!data.outside?.confirmed.some((c) => c.taskId === task.id);

function find(taskId: string | null) {
  if (taskId !== task.id)
    throw new Refusal(
      409,
      "This task is not from outside, so it needs no confirmation. Refresh the page.",
    );
}

// Refuses a start on a task from outside until the owner confirmed its text, as Ducky does.
export function checkOutside({
  taskId,
  prNumber,
}: Pick<ApprovedLaunch, "taskId" | "prNumber">) {
  const data = read();
  const pr = data.prs.find((p) => p.number === prNumber);
  const isAbout = taskId === task.id || (!!pr && linksTask(pr, task));
  if (!isAbout || isConfirmed(data)) return;
  const { id, title } = task;
  change((old) => ({
    ...old,
    outside: {
      confirmed: old.outside?.confirmed ?? [],
      asked: [{ taskId: id, title, author, at: new Date().toISOString() }],
    },
  }));
  throw new Refusal(
    409,
    "This task is from outside. Read and confirm its text first.",
    { confirm: id },
  );
}

export const outside: Route[] = [
  {
    method: "GET",
    path: "/api/outside",
    answer({ query }): OutsideText {
      find(query.get("task"));
      return {
        ...{ taskId: task.id, title: task.title, body, author, digest },
        ...{
          tooLong: false,
          state: isConfirmed(read()) ? "confirmed" : "unread",
        },
      };
    },
  },
  {
    method: "POST",
    path: "/api/outside",
    answer({ value }: Call<ConfirmRequest>) {
      find(value.taskId);
      if (value.digest !== digest)
        throw new Refusal(409, "The text changed. Read it again.");
      const { id: taskId, title } = task;
      change((old) => ({
        ...old,
        outside: {
          confirmed: [{ taskId, title, confirmedAt: new Date().toISOString() }],
          asked: [],
        },
      }));
    },
  },
];
