import { useQuery } from "@tanstack/react-query";
import { type About } from "../../shared/results.ts";
import {
  results,
  suspects,
  type ResultsRequest,
  type Suspects,
} from "../../shared/schema/results.ts";
import { useChoices, useClick } from "../lib/clicking.ts";
import { read } from "../lib/connection.ts";
import { withVerdict } from "../lib/results.ts";
import { useReadAgain } from "./useCosts.ts";

// Of the whole project, or only of a task and some pull requests. With the choices of the owner
// that they do not have yet.
export function useResults(project: string, about?: About) {
  const choices = useChoices("verdict").filter((c) => c.projectId === project);
  return useReadAgain(
    ["results", project],
    [
      "results",
      {
        project,
        task: about?.taskId || undefined,
        pulls: about?.pulls.join(),
      },
    ],
    results,
    "Cannot read the results.",
    !about,
    (data) => choices.reduce(withVerdict, data),
  );
}

export const useSuspects = (project: string, pull?: number) =>
  useQuery<Suspects>({
    queryKey: ["suspects", project, pull],
    enabled: pull !== undefined,
    retry: false,
    queryFn: ({ signal }) =>
      read("suspects", suspects, {
        values: { project, pull: String(pull) },
        ...{ signal, failure: "Cannot find who last changed these lines." },
      }),
  });

// Records what the owner says about a work, and shows it at once. Its note is at `form`.
export function useVerdict(title: string, done: string, form: string) {
  const act = useClick();
  return (request: ResultsRequest) =>
    act({
      ...{ kind: "verdict", request, title, form },
      // One after the other, so that a quick second choice is not lost.
      scope: "verdict " + request.projectId,
      said: () => done,
    });
}
