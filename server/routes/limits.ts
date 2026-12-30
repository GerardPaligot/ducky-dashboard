import { withinLimit } from "../../shared/edits.ts";
import { limitRequest } from "../../shared/schema/limits.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { notPlain } from "../team.ts";

export const limits: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/limits",
    touches: "ducky",
    answer({ value }) {
      const { bots, limits, projects, workflows } = ducky;
      const parsed = limitRequest.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Check the limit, then save again.");
      const request = parsed.data;
      if (
        request.type === "project" &&
        !projects.enabled().has(request.sourceId)
      )
        return refuse(403, notInDucky);
      if (request.type === "reviewers") {
        const answer = notPlain(ducky, { on: "reviewers", request });
        if (answer) return answer;
        const { reviewers, sourceId } = request;
        const workflow = workflowOf(workflows.list(), sourceId);
        const next = withinLimit(workflow, bots.list(), reviewers);
        if (next !== workflow) workflows.save(next);
      }
      limits.save(request);
      return ok();
    },
  },
];
