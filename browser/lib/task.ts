import { useQuery } from "@tanstack/react-query";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { taskContext } from "../../shared/schema/tasks.ts";
import { read } from "./connection.ts";

export const useTask = (project?: DuckyProject, taskId?: string) =>
  useQuery({
    queryKey: ["task", project?.id, taskId],
    enabled: !!project && !!taskId,
    retry: false,
    staleTime: 60000,
    refetchInterval: 60000,
    queryFn: ({ signal }) =>
      read(
        "/api/projects/" +
          encodeURIComponent(project!.id) +
          "/tasks/" +
          encodeURIComponent(taskId!),
        taskContext,
        { signal },
      ),
  });
