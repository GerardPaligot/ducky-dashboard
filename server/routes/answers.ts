import { type AgentAnswer } from "../../shared/schema/answers.ts";
import { agentGone, notListed, toolSilent } from "../messages.ts";
import { Refusal } from "../refusal.ts";
import { ok, refuse, type Routes } from "../route.ts";

// Never keep or log what an agent wrote.
export const answers: Routes = ({ directory, services }) => [
  {
    method: "GET",
    path: "/api/answer",
    owned: true,
    async answer({ query }) {
      const id = query.get("id");
      const catalog = await directory();
      // The catalog has no agent of a removed project.
      const agent = catalog.agents.find((a) => a.id === id);
      const tool = services.orchestrators.find(
        (o) => o.id === agent?.orchestrator,
      );
      if (!agent || !tool) return notListed(catalog, agentGone);
      try {
        return ok({
          ...(await tool.answer(agent.id)),
          working: ["running", "waiting"].includes(agent.status),
        } satisfies AgentAnswer);
      } catch (error) {
        if (error instanceof Refusal) throw error;
        return refuse(502, toolSilent(agent.orchestrator));
      }
    },
  },
];
