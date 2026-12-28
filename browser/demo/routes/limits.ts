import { withLimit } from "../../../shared/limits.ts";
import { reviewPlaceOf } from "../../../shared/local.ts";
import { limitRequest } from "../../../shared/schema/limits.ts";
import { teamId } from "../../../shared/schema/team.ts";
import { botsAt, removeFirst, workflowOf } from "../../../shared/workflows.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { settle } from "../starts.ts";
import { change, read } from "../state.ts";

export const limits: Route[] = [
  {
    method: "POST",
    path: "/api/limits",
    answer({ value }: Call) {
      const { data: request } = limitRequest.safeParse(value);
      if (!request) throw new Refusal(400, "Check the limit, then save again.");
      const { bots, sources, workflows } = read();
      if (
        "sourceId" in request &&
        !(request.type === "reviewers" && request.sourceId === teamId) &&
        !sources!.some((s) => s.id === request.sourceId)
      )
        throw new Refusal(403, "Add this project to Ducky first.");
      if (request.type === "reviewers") {
        const { sourceId, reviewers } = request;
        const here = botsAt(
          "review",
          workflowOf(workflows?.saved, sourceId),
          bots,
        ).length;
        if (reviewers < here)
          throw new Refusal(
            409,
            removeFirst(
              here,
              reviewers,
              reviewPlaceOf(workflows?.places, sourceId).in === "ducky",
            ),
          );
      }
      change((old) =>
        settle({ ...old, limits: withLimit(old.limits, request) }),
      );
    },
  },
];
