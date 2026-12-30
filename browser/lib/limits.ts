import { firstLimits } from "../../shared/limits.ts";
import { type LimitRequest } from "../../shared/schema/limits.ts";
import { useClick } from "./clicking.ts";
import { useDucky } from "./ducky.ts";
import { useEdit } from "./team.ts";

const saved = "Limit saved";

// The control of a limit, for its note.
export const limitForm = (type: LimitRequest["type"], sourceId = "") =>
  `limit ${type} ${sourceId}`;

// The limits, and how the owner changes one.
export function useLimitChange() {
  const { data, report } = useDucky();
  const click = useClick();
  const edit = useEdit();
  return {
    limits: data.limits ?? firstLimits,
    act(request: LimitRequest) {
      const plain = () =>
        void click({
          ...{ kind: "limit", request, title: "Limits" },
          // One after the other, so that a quick second choice is not lost.
          scope: "limit",
          form: limitForm(
            request.type,
            "sourceId" in request
              ? request.sourceId
              : "id" in request
                ? request.id
                : undefined,
          ),
          said: () => saved,
        });
      if (request.type === "reviewers")
        edit.send({
          ...{ edit: { on: "reviewers", request }, plain },
          done: () => report(saved),
        });
      else plain();
    },
  };
}
