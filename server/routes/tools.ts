import {
  orchestratorId,
  orchestratorNames,
  toolRef,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const tools: Routes = ({ services }) => {
  async function list(id: OrchestratorId) {
    try {
      return ok({ tools: await services.tools!.list(id) });
    } catch {
      return refuse(
        502,
        `Ducky could not read the tools of ${orchestratorNames[id]}. Check that it is running.`,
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
        return list(data);
      },
    },
    {
      // The owner changed something there.
      method: "POST",
      path: "/api/tools",
      // It reads the list of that tool itself, and nothing else changes outside Ducky.
      touches: "ducky",
      async answer({ value }) {
        const { data } = toolRef.strict().safeParse(value);
        if (!data || !isKnown(data.orchestrator))
          return refuse(400, "Choose a tool.");
        await services.tools!.again(data);
        return list(data.orchestrator);
      },
    },
  ];
};
