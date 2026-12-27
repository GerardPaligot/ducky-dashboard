import {
  type Results,
  type ResultsRequest,
  type Suspects,
} from "../../../shared/schema/results.ts";
import { causeOf } from "../../lib/results.ts";
import { empty, results as recorded, suspected } from "../data/results.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";
import { projectOf } from "./projects.ts";

let all = recorded;

const resultsOf = (projectId: string): Results =>
  all[projectId] ?? empty(projectOf(projectId).repository);

function after(old: Results, request: ResultsRequest): Results {
  if (request.type === "cause") {
    const { cause, item } = request;
    const current = causeOf(old, [item]);
    return {
      ...old,
      causes: [
        ...old.causes.filter((c) => c !== current),
        ...(cause
          ? [
              {
                projectId: request.projectId,
                item,
                cause,
                at: new Date().toISOString(),
              },
            ]
          : []),
      ],
    };
  }
  const find = (id?: string) =>
    old.findings.find((f) => f.pull === request.pull && f.id === id);
  const finding = find(request.id);
  if (!finding) throw new Refusal(404, "This finding is not recorded.");
  if (request.type === "judge")
    return {
      ...old,
      findings: old.findings.map((f) =>
        f === finding ||
        (f.pull === finding.pull && f.problem && f.problem === finding.problem)
          ? { ...f, importance: request.importance, byYou: true }
          : f,
      ),
    };
  const target = find(request.with);
  const problem = target?.problem ?? crypto.randomUUID();
  return {
    ...old,
    findings: old.findings.map((f) =>
      f === finding
        ? {
            ...{ ...f, problem, byYou: true },
            importance: target ? target.importance : f.importance,
          }
        : f === target
          ? { ...f, problem }
          : f,
    ),
  };
}

export const results: Route[] = [
  {
    method: "GET",
    path: "/api/results",
    answer: ({ query }) => resultsOf(query.get("project")!),
  },
  {
    method: "GET",
    path: "/api/results/suspects",
    answer: (): Suspects => ({ pulls: suspected }),
  },
  {
    method: "POST",
    path: "/api/results",
    answer({ value }: Call<ResultsRequest>) {
      const { projectId } = value;
      all = { ...all, [projectId]: after(resultsOf(projectId), value) };
      changed();
    },
  },
];
