import { type TaskEndRequest } from "../../../shared/schema/task-ends.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { endTask } from "./written.ts";

export const taskEnds: Route[] = [
  {
    method: "POST",
    path: "/api/task-ends",
    // No command runs, so each one works at once.
    answer({ value }: Call<TaskEndRequest>) {
      if (value.type === "mark") return endTask(value.taskId);
      const end = read().taskEnds?.find((e) => e.id === value.id);
      if (!end || end.tries !== value.tries)
        throw new Refusal(409, "This changed. Refresh the page.");
      change((old) => ({
        ...old,
        taskEnds: old.taskEnds?.filter((e) => e !== end),
      }));
      endTask(end.taskId);
    },
  },
];
