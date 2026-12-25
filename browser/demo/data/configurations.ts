import { type Configuration } from "../../../shared/schema/configurations.ts";

export const configurations: Configuration[] = [
  {
    sourceId: "notes",
    side: "first",
    profile: "all",
    settings: {
      orchestrator: "paseo",
      account: "codex",
      provider: "codex",
      model: "demo-codex",
      reasoning: "low",
    },
  },
  {
    sourceId: "notes",
    side: "first",
    profile: "investigator",
    settings: {
      orchestrator: "paseo",
      account: "claude-personal",
      provider: "claude",
      model: "demo-claude",
      reasoning: "high",
    },
  },
];
