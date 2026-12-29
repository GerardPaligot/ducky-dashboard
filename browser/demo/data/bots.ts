import { assistant as first } from "../../../shared/chat.ts";
import { type Bot, type Suggestion } from "../../../shared/schema/bots.ts";
import { canReview } from "../../../shared/schema/kinds.ts";
import { profiles } from "../../../shared/schema/profiles.ts";
import { work } from "./folders.ts";
import { android } from "./projects.ts";

// The Android project has a bot of each kind, and a second one of two of them. Its
// Chief of Staff is with its plan. Notes has none, and the choices of an older
// version.
const team: Omit<Bot, "id" | "sourceId" | "comments">[] = [
  {
    name: "Implementer",
    picture: "bird",
    kind: "implementer",
    settings: {
      orchestrator: "paseo",
      account: "codex",
      provider: "codex",
      model: "demo-codex",
      reasoning: "high",
    },
    instructions: "Keep each change small.",
  },
  {
    name: "Second opinion",
    picture: "shrimp",
    kind: "implementer",
    settings: {
      orchestrator: "paseo",
      account: "claude",
      provider: "claude",
      model: "demo-claude",
    },
    instructions: "Start with the simplest design.",
  },
  {
    name: "Reviewer",
    picture: "cat",
    kind: "reviewer",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Architect",
    picture: "turtle",
    kind: "architect",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Optimizer",
    picture: "panda",
    kind: "optimizer",
    settings: {
      orchestrator: "paseo",
      account: "codex",
      provider: "codex",
      model: "demo-codex",
      reasoning: "high",
    },
    instructions: "",
  },
  {
    name: "Documenter",
    picture: "rabbit",
    kind: "documenter",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "The guide is in `docs`.",
  },
  {
    name: "Guardian",
    picture: "shell",
    kind: "guardian",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "The rules about security are in `docs/security.md`.",
  },
  {
    name: "Challenger",
    picture: "dog",
    kind: "challenger",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Simplifier",
    picture: "worm",
    kind: "simplifier",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Tester",
    picture: "rat",
    kind: "tester",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions:
      "Start a new emulator with `scripts/emulator --test-data`, then install the debug build.",
  },
  {
    name: "Designer",
    picture: "snail",
    kind: "designer",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions:
      "Start the app with `scripts/emulator --test-data`. The design system is in `docs/design-system.md`.",
  },
  {
    ...first,
    picture: "duck",
    kind: "assistant",
    settings: { orchestrator: "orca", account: "system", provider: "claude" },
  },
  {
    name: "Release planner",
    picture: "squirrel",
    kind: "assistant",
    settings: { orchestrator: "orca", account: "system", provider: "claude" },
    instructions: "Say what is ready for the next release, and what blocks it.",
  },
];

export const bots = team.map((bot): Bot => ({
  ...bot,
  id: crypto.randomUUID(),
  sourceId: android,
  comments: canReview(bot.kind),
}));

export const [assistant, planner] = bots.filter((b) => b.kind === "assistant");

const shared: Suggestion["settings"] = {
  orchestrator: "paseo",
  account: "codex",
  provider: "codex",
  model: "demo-codex",
  reasoning: "low",
};

export const suggestions: Suggestion[] = profiles.map(({ id }) => ({
  sourceId: work + "/notes",
  use: id,
  settings:
    id === "docs-writer"
      ? {
          orchestrator: "paseo",
          account: "claude-personal",
          provider: "claude",
          model: "demo-claude",
          reasoning: "high",
        }
      : shared,
}));
