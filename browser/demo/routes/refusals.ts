import { seenRequest } from "../../../shared/schema/refusals.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { projectOf } from "./projects.ts";

export const refusals: Route[] = [
  {
    method: "GET",
    path: "/api/refusals",
    answer({ query }) {
      const { id } = projectOf(query.get("project") ?? "");
      return { refusals: read().refusals!.filter((r) => r.projectId === id) };
    },
  },
  {
    method: "POST",
    path: "/api/refusals/seen",
    answer({ value }: Call) {
      const { data: request } = seenRequest.safeParse(value);
      if (!request) throw new Refusal(400, "Say which agent you saw.");
      change((old) => ({
        ...old,
        refusals: old.refusals?.map((r) =>
          r.agentId === request.agentId ? { ...r, seen: r.count } : r,
        ),
      }));
    },
  },
];
