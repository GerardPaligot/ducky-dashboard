import { useMutation } from "@tanstack/react-query";
import { firstLimits, withLimit } from "../../shared/limits.ts";
import { type LimitRequest } from "../../shared/schema/limits.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client, holding } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { useEdit } from "./team.ts";

// The limits, and how the owner changes one. The page that shows them shows `error` too.
export function useLimitChange() {
  const { data, notify, refresh, report } = useDucky();
  const gone = useGone();
  const edit = useEdit();
  const finished = () => report("Limit saved");
  const { mutate, error, isPending, variables } = useMutation({
    mutationKey: holding("limit"),
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "limit" },
    async mutationFn(request: LimitRequest) {
      await send("/api/limits", request, "The limit was not changed.");
      // A refresh can take seconds, and the page must not show the old value meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) => old && { ...old, limits: withLimit(old.limits, request) },
      );
    },
    onSuccess: finished,
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  return {
    error,
    // With the one that is being saved, so that a control shows it at once.
    limits: isPending
      ? withLimit(data.limits, variables)
      : (data.limits ?? firstLimits),
    act(request: LimitRequest) {
      const plain = () => mutate(request);
      if (request.type === "reviewers")
        edit.send({
          ...{ edit: { on: "reviewers", request }, plain },
          done: finished,
        });
      else plain();
    },
  };
}
