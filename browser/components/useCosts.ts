import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { type z } from "zod";
import { projectCosts, taskCosts } from "../../shared/schema/costs.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

// Reads it again with each refresh of the page. The old answer stays meanwhile.
export function useReadAgain<Schema extends z.ZodType>(
  queryKey: string[],
  address: string,
  schema: Schema,
  failure: string,
) {
  const { readAt } = useDucky();
  const query = useQuery<z.infer<Schema>>({
    queryKey: [...queryKey, address],
    retry: false,
    queryFn: ({ signal }) => read(address, schema, { signal, failure }),
  });
  const { refetch } = query;
  useEffect(() => {
    // The one that runs can be slow the first time, so it goes on.
    void refetch({ cancelRefetch: false });
  }, [readAt]);
  return query;
}

const useCosts = <Schema extends z.ZodType>(
  about: "task" | "project",
  ids: Record<string, string>,
  schema: Schema,
) =>
  useReadAgain(
    ["costs"],
    `/api/costs/${about}?` + new URLSearchParams(ids),
    schema,
    "Cannot read the costs.",
  );

export const useTaskCosts = (project: string, task: string) =>
  useCosts("task", { project, task }, taskCosts);

export const useProjectCosts = (project: string) =>
  useCosts("project", { project }, projectCosts);
