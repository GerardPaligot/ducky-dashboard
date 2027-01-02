import { refusalsAnswer, seenRequest } from "../../shared/schema/refusals.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

// What `server/caller-rule.ts` saved.
export const refusals: Routes = ({ projects, refusals }) => [
  {
    method: "GET",
    path: "/api/refusals",
    owned: true,
    answer({ query }) {
      const project = query.get("project");
      return project && projects.list().some((p) => p.id === project)
        ? ok(refusalsAnswer.parse({ refusals: refusals.list(project) }))
        : refuse(404, notInDucky);
    },
  },
  {
    method: "POST",
    path: "/api/refusals/seen",
    touches: "ducky",
    answer(call) {
      const { data } = seenRequest.safeParse(call.value);
      if (!data) return refuse(400, "Say which agent you saw.");
      call.failure = "It was not saved. Try again.";
      refusals.see(data.agentId);
      return ok();
    },
  },
];
