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
  // A part of the page that opens later uses what was read since the last refresh.
  shared = false,
  select?: (data: z.infer<Schema>) => z.infer<Schema>,
) {
  const { readAt } = useDucky();
  const query = useQuery<z.infer<Schema>>({
    queryKey: [...queryKey, address],
    retry: false,
    queryFn: ({ signal }) => read(address, schema, { signal, failure }),
    refetchOnMount: !shared,
    select,
  });
  const { dataUpdatedAt, refetch } = query;
  useEffect(() => {
    // The one that runs can be slow the first time, so it goes on.
    if (!shared || dataUpdatedAt < readAt)
      void refetch({ cancelRefetch: false });
  }, [readAt]);
  return query;
}

const useCosts = <Schema extends z.ZodType>(
  about: "task" | "project",
  ids: Record<string, string>,
  schema: Schema,
  shared?: boolean,
) =>
  useReadAgain(
    ["costs"],
    `/api/costs/${about}?` + new URLSearchParams(ids),
    schema,
    "Cannot read the costs.",
    shared,
  );

export const useTaskCosts = (project: string, task: string) =>
  useCosts("task", { project, task }, taskCosts);

export const useProjectCosts = (project: string) =>
  useCosts("project", { project }, projectCosts, true);
