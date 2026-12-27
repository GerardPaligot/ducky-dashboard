import { type Bot } from "../../../shared/schema/bots.ts";
import { type ProjectLimits } from "../../../shared/schema/limits.ts";
import { type ReviewRule } from "../../../shared/schema/rules.ts";
import { teamId } from "../../../shared/schema/team.ts";
import { author, type Workflow } from "../../../shared/schema/workflows.ts";

const claude = {
  orchestrator: "paseo",
  account: "claude",
  provider: "claude",
} as const;

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId: teamId, name, picture: "bird", kind: "implementer" },
  ...{ settings: claude, instructions: "", comments: false },
  ...more,
});

const reader = bot("Reader", {
  ...{ picture: "cat", kind: "reviewer", comments: true },
  instructions: "Say what breaks first, then what is only a question.",
});

const keeper = bot("Keeper", {
  ...{ picture: "shell", kind: "reviewer", comments: true },
  instructions: "Look only at the data that this change can lose.",
});

const judge = bot("Judge", { picture: "dog", kind: "chief" });

export const bots: Bot[] = [
  bot("Builder", {
    settings: {
      ...{ orchestrator: "paseo", account: "codex", provider: "codex" },
      ...{ model: "demo-codex", reasoning: "high" },
    },
    instructions: "Keep each change small.",
  }),
  reader,
  keeper,
  judge,
  // Recipes has an Architect with this name.
  bot("Sage", {
    ...{ picture: "rabbit", kind: "documenter" },
    instructions: "Write short sentences.",
  }),
  // Only Orca has its account, and some projects are only in Paseo.
  bot("Helper", {
    ...{ picture: "duck", kind: "assistant", createsIssues: true },
    settings: { orchestrator: "orca", account: "system", provider: "claude" },
  }),
];

export const workflow: Workflow = {
  ...{ sourceId: teamId, on: true, openPR: true },
  ...{ review: [reader.id, keeper.id], fix: author, final: judge.id },
};

export const rules: ReviewRule[] = [
  { sourceId: teamId, botId: keeper.id, files: ["server/", "*.sql"] },
];

export const limits: ProjectLimits = { sourceId: teamId, reviewers: 4 };
