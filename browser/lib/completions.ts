import { useMutation } from "@tanstack/react-query";
import { withClick } from "../../shared/completions.ts";
import { type CompletionRequest } from "../../shared/schema/completions.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client, holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";

const notices: Record<CompletionRequest["type"], string> = {
  complete: "Ducky completes the task soon",
  send: "Your text goes to the agent soon",
  stop: "Check stopped",
  resume: "Ducky goes on with the result",
  leave: "The task stays open",
};

// Changes how a task ends. The card shows `error`.
export function useResultChange({ done }: { done?: () => void } = {}) {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error, isPending } = useMutation({
    mutationKey: holding("result"),
    async mutationFn(request: CompletionRequest) {
      await send("/api/completions", request, "The task was not changed.");
      // A refresh can take seconds, and the field must not come back meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) =>
          old && {
            ...old,
            completions: withClick(
              ...([
                old.completions,
                request,
                new Date().toISOString(),
              ] as const),
            ),
          },
      );
    },
    onSuccess(_, { type }) {
      if (!gone.current) done?.();
      report(notices[type]);
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: isPending,
    error,
    act(request: CompletionRequest) {
      if (!isHeld("result")) mutate(request);
    },
  };
}
