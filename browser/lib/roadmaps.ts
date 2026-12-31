import { type RoadmapRequest } from "../../shared/schema/roadmaps.ts";
import { titleOf } from "../../shared/roadmaps.ts";
import { onRoadmap, useClick, useOff } from "./clicking.ts";
import { type Again } from "./clicks.ts";
import { useDucky } from "./ducky.ts";
import { useForm } from "./forms.ts";
import { roadmapEntry } from "../../shared/state/work.ts";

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
    case "without":
      return "The step goes on without the other plan";
    case "rename":
      return "Plan renamed";
    case "dismiss":
      return "Plan removed from this page";
  }
}

// Changes a plan of the Chief of Staff. A dialog gives `again`, which shows it once more
// after a failure, and closes at the click.
export function useRoadmapChange(id: string, again?: Again) {
  const { data, finish } = useDucky();
  const act = useClick();
  const form = useForm();
  const on = onRoadmap(id);
  const off = useOff(on);
  const roadmap = data.roadmaps?.find((r) => r.id === id);
  return {
    off,
    act(request: RoadmapRequest) {
      const accepted = act({
        ...{ kind: "roadmap", request, on, again, form },
        title: roadmap ? titleOf(roadmap) : "Plan",
        place: roadmap && { entry: roadmapEntry(roadmap) },
        said: () => noticeOf(request, data.plans?.paused),
      });
      if (accepted && again) finish();
    },
  };
}
