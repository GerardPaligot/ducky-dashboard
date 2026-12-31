import {
  type Results,
  type ResultsRequest,
  type Suspects,
} from "../../../shared/schema/results.ts";
import { aboutIn, isAbout } from "../../../shared/results.ts";
import { withVerdict } from "../../lib/results.ts";
import { empty, results as recorded, suspected } from "../data/results.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";
import { projectOf } from "./projects.ts";

let all = recorded;

// With what the owner said since.
export const resultsOf = (projectId: string): Results =>
  all[projectId] ?? empty(projectOf(projectId).repository);

// As the server, which reads only what the page asks for.
function only(all: Results, query: URLSearchParams): Results {
  const about = aboutIn(query);
  if (!about) return all;
  const { findings, steps, works } = all;
  const isAsked = isAbout(about, [...steps, ...works]);
  return {
    ...{ ...all, steps: steps.filter(isAsked), works: works.filter(isAsked) },
    findings: findings.filter(({ pull }) => isAsked({ pull })),
    pulls: all.pulls.filter((p) => isAsked({ pull: p.number })),
    checks: [],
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
      const old = resultsOf(projectId);
      const next = withVerdict(old, value);
      if (next === old) throw new Refusal(404, "This finding is not recorded.");
      all = { ...all, [projectId]: next };
      changed();
    },
  },
];
