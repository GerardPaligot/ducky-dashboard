import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { type z } from "zod";
import { type PageRead, type Values } from "../../shared/page-calls.ts";
import { projectCosts, taskCosts } from "../../shared/schema/costs.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

// Reads it again with each refresh of the page. The old answer stays meanwhile.
export function useReadAgain<Schema extends z.ZodType, Name extends PageRead>(
  queryKey: string[],
  [call, values]: [Name, Values<Name>],
  schema: Schema,
  failure: string,
  // A part of the page that opens later uses what was read since the last refresh.
  shared = false,
  select?: (data: z.infer<Schema>) => z.infer<Schema>,
) {
  const { readAt } = useDucky();
  const query = useQuery<z.infer<Schema>>({
    queryKey: [...queryKey, call, values],
    retry: false,
    queryFn: ({ signal }) => read(call, schema, { values, signal, failure }),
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

const unread = "Cannot read the costs.";

export const useTaskCosts = (project: string, task: string) =>
  useReadAgain(["costs"], ["task-costs", { project, task }], taskCosts, unread);

export const useProjectCosts = (project: string) =>
  useReadAgain(
    ["costs"],
    ["project-costs", { project }],
    projectCosts,
    unread,
    true,
  );
