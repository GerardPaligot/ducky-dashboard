import { computerId, type ComputerId } from "../../shared/places.ts";
import {
  orchestratorId,
  orchestratorNames,
  toolRef,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { nameIn } from "../elsewhere.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const tools: Routes = ({ services }) => {
  async function list(id: OrchestratorId, computer?: ComputerId) {
    try {
      return ok({ tools: await services.tools!.list(id, computer) });
    } catch {
      return refuse(
        502,
        `Ducky could not read the tools of ${orchestratorNames[id]}${computer ? ` on ${nameIn(services, computer)}` : ""}. Check that it is running.`,
      );
    }
  }
  const isKnown = (id?: OrchestratorId) =>
    services.orchestrators.some((o) => o.id === id);
  return [
    {
      method: "GET",
      path: "/api/tools",
      async answer({ query }) {
        const { data } = orchestratorId.safeParse(query.get("orchestrator"));
        if (!data || !isKnown(data))
          return refuse(400, "Choose a configured orchestrator.");
        const { data: computer } = computerId.safeParse(query.get("computer"));
        return list(data, computer);
      },
    },
    {
      // The owner changed something there.
      method: "POST",
      path: "/api/tools",
      // It reads the list of that tool itself, and nothing else changes outside Ducky.
      touches: "ducky",
      async answer({ value }) {
        const { data } = toolRef
          .extend({ computer: computerId.optional() })
          .strict()
          .safeParse(value);
        if (!data || !isKnown(data.orchestrator))
          return refuse(400, "Choose a tool.");
        const { computer, ...ref } = data;
        await services.tools!.again(ref, computer);
        return list(ref.orchestrator, computer);
      },
    },
  ];
};
