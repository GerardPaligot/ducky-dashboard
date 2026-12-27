import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  results,
  suspects,
  type Results,
  type ResultsRequest,
  type Suspects,
} from "../../shared/schema/results.ts";
import { client } from "../lib/client.ts";
import { read, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";

const address = (path: string, query: Record<string, string>) =>
  path + "?" + new URLSearchParams(query);

// Reads them again with each refresh of the page. The old ones stay meanwhile.
export function useResults(project: string) {
  const { readAt } = useDucky();
  const query = useQuery<Results>({
    queryKey: ["results", project],
    retry: false,
    queryFn: ({ signal }) =>
      read(address("/api/results", { project }), results, {
        signal,
        failure: "Cannot read the results.",
      }),
  });
  const { refetch } = query;
  useEffect(() => {
    void refetch({ cancelRefetch: false });
  }, [readAt]);
  return query;
}

export const useSuspects = (project: string, pull?: number) =>
  useQuery<Suspects>({
    queryKey: ["suspects", project, pull],
    enabled: pull !== undefined,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        address("/api/results/suspects", { project, pull: String(pull) }),
        suspects,
        { signal, failure: "Cannot find who last changed these lines." },
      ),
  });

// Records what the owner says. The page that shows the results shows `error` too.
export function useResultChange(done: string) {
  const { notify, report } = useDucky();
  const gone = useGone();
  return useMutation({
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "results" },
    async mutationFn(request: ResultsRequest) {
      await send("/api/results", request, "Your choice was not saved.");
      await client.refetchQueries({ queryKey: ["results", request.projectId] });
    },
    onSuccess: () => report(done),
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
  });
}
