import { reviewPlaceOf } from "../../../shared/local.ts";
import { type CanStack } from "../../../shared/schema/workflows.ts";
import { Refusal, type Route } from "../route.ts";
import { read } from "../state.ts";

export const stacks: Route[] = [
  {
    method: "GET",
    path: "/api/stacks",
    answer({ query }): CanStack {
      const { projects, workflows } = read();
      const project = projects!.find(
        (p) => p.sourceId === query.get("sourceId"),
      );
      if (!project) throw new Refusal(403, "Add this project to Ducky first.");
      return reviewPlaceOf(workflows?.places, project.sourceId).in === "ducky"
        ? { can: true }
        : { can: false, why: "Only when the bots review in Ducky first." };
    },
  },
];
