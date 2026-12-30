import { useMutation } from "@tanstack/react-query";
import { withCorrection } from "../../shared/goals.ts";
import { type GoalRequest } from "../../shared/schema/goals.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client, holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";

// Tells a bot that its goal is not what the owner meant.
export function useCorrection({ done }: { done: () => void }) {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error, isPending } = useMutation({
    mutationKey: holding("goal"),
    async mutationFn(request: GoalRequest) {
      await send("/api/goals", request, "Your words were not sent.");
      // A refresh can take seconds, and the field must not come back meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) =>
          old && {
            ...old,
            goals: withCorrection(old.goals, request, new Date().toISOString()),
          },
      );
    },
    onSuccess() {
      done();
      report("Your words go to the bot soon");
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: isPending,
    error,
    correct(request: GoalRequest) {
      if (!isHeld("goal")) mutate(request);
    },
  };
}
