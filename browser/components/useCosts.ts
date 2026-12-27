import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { type z } from "zod";
import { projectCosts, taskCosts } from "../../shared/schema/costs.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

// Reads costs again with each refresh of the page. The old ones stay meanwhile.
function useCosts<Schema extends z.ZodType>(
  about: "task" | "project",
  ids: Record<string, string>,
  schema: Schema,
) {
  const { readAt } = useDucky();
  const address = `/api/costs/${about}?` + new URLSearchParams(ids);
  const query = useQuery<z.infer<Schema>>({
    queryKey: ["costs", address],
    retry: false,
    queryFn: ({ signal }) =>
      read(address, schema, { signal, failure: "Cannot read the costs." }),
  });
  const { refetch } = query;
  useEffect(() => {
    // The one that runs can be slow the first time, so it goes on.
    void refetch({ cancelRefetch: false });
  }, [readAt]);
  return query;
}

export const useTaskCosts = (project: string, task: string) =>
  useCosts("task", { project, task }, taskCosts);

export const useProjectCosts = (project: string) =>
  useCosts("project", { project }, projectCosts);
