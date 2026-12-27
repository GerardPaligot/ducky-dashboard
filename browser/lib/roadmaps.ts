import { useIsMutating, useMutation } from "@tanstack/react-query";
import { type RoadmapRequest } from "../../shared/schema/roadmaps.ts";
import { holding, isHeld } from "./client.ts";
import { Refused, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";

function noticeOf({ type }: RoadmapRequest, paused?: boolean) {
  switch (type) {
    case "approve":
      return paused
        ? "Plan approved. Planned starts are paused now."
        : "Plan approved. Ducky starts its steps.";
    case "edit":
      return "Plan changed. It waits for your approval.";
    case "refuse":
      return "Plan refused. Nothing started.";
    case "stop":
      return "Plan stopped. Nothing new starts.";
    case "retry":
      return "Ducky starts this step again";
    case "leave":
      return "Step left out";
    case "dismiss":
      return "Plan removed from this page";
  }
}

// Changes a plan of the Chief of Staff. A dialog shows `error` itself. A page has no
// place for it, so it asks for a notice.
export function useRoadmapChange({ notice = false } = {}) {
  const { data, finish, notify, refresh, report } = useDucky();
  const gone = useGone();
  const reason = (error: Error) =>
    error instanceof Refused
      ? error.message
      : "Ducky gave no answer. Look at the plan before you try again.";
  const { mutate, error } = useMutation({
    mutationKey: holding("roadmap"),
    mutationFn: (request: RoadmapRequest) =>
      send("/api/roadmaps", request, "Ducky could not change this plan."),
    onSuccess(_, request) {
      if (!notice && !gone.current) finish();
      report(noticeOf(request, data.plans?.paused));
    },
    onError(error) {
      if (notice || gone.current) notify(reason(error), true);
    },
    // Also after a refusal, because the plan can be another version.
    onSettled: () => void refresh(),
  });
  return {
    busy: useIsMutating({ mutationKey: holding("roadmap") }) > 0,
    error: error && reason(error),
    act(request: RoadmapRequest) {
      if (!isHeld("roadmap")) mutate(request);
    },
  };
}
