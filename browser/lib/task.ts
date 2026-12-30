import { useQuery } from "@tanstack/react-query";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { taskContext, type TaskContext } from "../../shared/schema/tasks.ts";
import { read, Refused } from "./connection.ts";
import { learn } from "./replace.ts";

export const isGone = (error: Error | null) =>
  error instanceof Refused && error.status === 404;

export const useTask = (
  project?: DuckyProject,
  taskId?: string,
  listed = true,
  // Only one read, when no page needs the task again.
  once = false,
) =>
  useQuery<TaskContext>({
    queryKey: ["task", project?.id, taskId],
    enabled: !!project && !!taskId,
    retry: false,
    staleTime: 60000,
    // Without a list that has it, a task that is gone does not come back.
    refetchInterval: ({ state }) =>
      once || (!listed && isGone(state.error)) ? false : 60000,
    async queryFn({ signal }) {
      const answer = await read(
        "/api/projects/" +
          encodeURIComponent(project!.id) +
          "/tasks/" +
          encodeURIComponent(taskId!),
        taskContext,
        { signal },
      );
      // The lists show it too, also after the details close.
      learn({ tasks: [answer.task], prs: answer.prs });
      return answer;
    },
  });
