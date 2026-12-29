import { z } from "zod";
import { agentServices } from "../../services/index.ts";

export const orchestratorId = z.enum(agentServices().map((s) => s.id));

export type OrchestratorId = z.infer<typeof orchestratorId>;

export const orchestratorNames: Record<OrchestratorId, string> =
  Object.fromEntries(agentServices().map((s) => [s.id, s.name]));

export const provider = z.enum(["claude", "codex"]);

export type Provider = z.infer<typeof provider>;

export const providerNames: Record<Provider, string> = {
  claude: "Claude Code",
  codex: "Codex",
};
