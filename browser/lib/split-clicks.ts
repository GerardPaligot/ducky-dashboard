import { type SplitRequest } from "../../shared/schema/splits.ts";
import { onSplit, useClick, useOff } from "./clicking.ts";
import { type Again } from "./clicks.ts";
import { useDucky } from "./ducky.ts";
import { splitEntry } from "../../shared/state/splits.ts";

export type SplitClick = Exclude<SplitRequest, { type: "start" }>;

function noticeOf({ type }: SplitClick, paused?: boolean) {
  switch (type) {
    case "answer":
      return "Answers saved. The Architect splits the task now.";
    case "goal":
    case "edit":
      return "Split changed";
    case "merge":
      return "Two sub tasks are one now";
    case "remove":
      return "Sub task removed";
    case "move":
      return "Order changed";
    case "again":
      return "The Architect makes another split";
    case "approve":
      return paused
        ? "Split approved. Planned starts are paused now."
        : "Split approved. Ducky starts the first sub task.";
    case "whole":
      return "The whole task starts soon";
    case "stop":
      return "Split stopped. Nothing new starts.";
    case "goOn":
      return "The split goes on";
    case "retry":
      return "Ducky starts it again";
    case "leave":
      return "Sub task left out";
  }
}

// Changes the split of a task. `said` is for a change that a screen reader has to hear in
// other words.
export function useSplitChange(
  { id, taskId, title }: { id: string; taskId: string; title: string },
  again?: Again,
) {
  const { data } = useDucky();
  const act = useClick();
  const on = onSplit({ id, taskId });
  const off = useOff(on);
  const split = data.splits?.find((s) => s.id === id);
  return {
    ...{ off, on },
    act: (request: SplitClick, said?: string) =>
      act({
        ...{ kind: "split", request, on, again, title },
        place: split && { entry: splitEntry(split) },
        said: () => said ?? noticeOf(request, data.plans?.paused),
      }),
  };
}
