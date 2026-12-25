import { z } from "zod";

export const orchestratorId = z.enum(["paseo", "orca"]);

export type OrchestratorId = z.infer<typeof orchestratorId>;

export const orchestratorNames = {
  paseo: "Paseo",
  orca: "Orca",
} as const satisfies Record<OrchestratorId, string>;

export const provider = z.enum(["claude", "codex"]);

export type Provider = z.infer<typeof provider>;

export const providerNames: Record<Provider, string> = {
  claude: "Claude Code",
  codex: "Codex",
};
