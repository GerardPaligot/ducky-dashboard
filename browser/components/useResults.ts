import { useMutation, useQuery } from "@tanstack/react-query";
import { type About } from "../../shared/results.ts";
import {
  results,
  suspects,
  type ResultsRequest,
  type Suspects,
} from "../../shared/schema/results.ts";
import { client } from "../lib/client.ts";
import { read, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { useReadAgain } from "./useCosts.ts";

const address = (path: string, query: Record<string, string>) =>
  path + "?" + new URLSearchParams(query);

// Of the whole project, or only of a task and some pull requests, or of the last days.
export const useResults = (project: string, about?: About) =>
  useReadAgain(
    ["results", project],
    address("/api/results", {
      project,
      ...(about &&
        ("days" in about
          ? { days: String(about.days) }
          : {
              ...(about.taskId && { task: about.taskId }),
              pulls: about.pulls.join(),
            })),
    }),
    results,
    "Cannot read the results.",
  );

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
