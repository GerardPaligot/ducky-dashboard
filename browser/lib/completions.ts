import { type CompletionRequest } from "../../shared/schema/completions.ts";
import { onResult, useClick, useOff } from "./clicking.ts";
import { useDucky } from "./ducky.ts";
import { completionNotices } from "../../shared/state/follow-notes.ts";
import { resultEntry } from "../../shared/state/work.ts";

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
        said: () => completionNotices[request.type],
      });
      if (accepted) done?.();
    },
  };
}
