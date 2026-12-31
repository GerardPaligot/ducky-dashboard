import { reviewersProblem } from "../../../shared/edits.ts";
import { withLimit } from "../../../shared/limits.ts";
import { limitRequest } from "../../../shared/schema/limits.ts";
import { isTeamId } from "../../../shared/schema/team.ts";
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
      const { sources } = read();
      if (
        "sourceId" in request &&
        !(request.type === "reviewers" && isTeamId(request.sourceId)) &&
        !sources!.some((s) => s.id === request.sourceId)
      )
        throw new Refusal(403, "Add this project to Ducky first.");
      const problem =
        request.type === "reviewers" && reviewersProblem(request, read());
      if (problem) throw new Refusal(409, problem);
      change((old) =>
        settle({ ...old, limits: withLimit(old.limits, request) }),
      );
    },
  },
];
