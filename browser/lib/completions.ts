import { type CompletionRequest } from "../../shared/schema/completions.ts";
import { onResult, useClick, useOff } from "./clicking.ts";
import { useDucky } from "./ducky.ts";
import { resultEntry } from "../../shared/state/work.ts";

const notices: Record<CompletionRequest["type"], string> = {
  complete: "Ducky completes the task soon",
  send: "Your text goes to the agent soon",
  stop: "Check stopped",
  resume: "Ducky goes on with the result",
  leave: "The task stays open",
};

// Changes how a task ends. `done` runs at the click.
export function useResultChange({
  on,
  done,
}: {
  on: string[];
  done?: () => void;
}) {
  const { data, shown } = useDucky();
  const act = useClick();
  const off = useOff(on);
  return {
    busy: !!off,
    off,
    act(request: CompletionRequest) {
      const completion = [shown, data]
        .flatMap((v) => v.completions ?? [])
        .find((c) => c.id === request.id);
      const accepted = act({
        ...{ kind: "result", request },
        title: completion?.title ?? "Result",
        on: completion ? onResult(completion) : on,
        place: completion && { entry: resultEntry(completion) },
        said: () => notices[request.type],
      });
      if (accepted) done?.();
    },
  };
}
