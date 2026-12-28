import {
  type Results,
  type ResultsRequest,
  type Suspects,
} from "../../../shared/schema/results.ts";
import {
  aboutIn,
  isAbout,
  problemOf,
  regroup,
} from "../../../shared/results.ts";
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
  const all = old.findings.filter((f) => f.pull === request.pull);
  const target = find(request.type === "group" ? request.with : undefined);
  const chosen = new Map(
    (request.type === "judge"
      ? problemOf(all, finding).map(({ id, problem }) => ({
          ...{ id, problem, importance: request.importance },
        }))
      : regroup(all, finding, target)
    ).map((f) => [f.id, f]),
  );
  return {
    ...old,
    findings: old.findings.map((f) =>
      f.pull === request.pull && chosen.has(f.id)
        ? { ...f, ...chosen.get(f.id), byYou: true }
        : f,
    ),
  };
}

// As the server, which reads only what the panel of a task or of a pull request shows.
function only(all: Results, query: URLSearchParams): Results {
  const about = aboutIn(query);
  if (!about) return all;
  const { findings, steps, works } = all;
  const isAsked = isAbout(about, [...steps, ...works]);
  return {
    ...{ ...all, steps: steps.filter(isAsked), works: works.filter(isAsked) },
    findings: findings.filter(({ pull }) => isAsked({ pull })),
    pulls: all.pulls.filter((p) => isAsked({ pull: p.number })),
  };
}

export const results: Route[] = [
  {
    method: "GET",
    path: "/api/results",
    answer: ({ query }) => only(resultsOf(query.get("project")!), query),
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
