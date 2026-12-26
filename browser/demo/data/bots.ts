import { assistant as first, chatJob } from "../../../shared/chat.ts";
import { type Bot, type Suggestion } from "../../../shared/schema/bots.ts";
import { canPost, profiles } from "../../../shared/schema/profiles.ts";
import { work } from "./folders.ts";
import { android } from "./projects.ts";

// The Android project has a team. Notes has none, and the choices of an older
// version.
const team: Omit<Bot, "id" | "sourceId" | "comments">[] = [
  {
    name: "Implementer",
    picture: "bird",
    job: "auto",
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
    picture: "turtle",
    job: "auto",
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
    job: "reviewer",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Performance improver",
    picture: "panda",
    job: "perf-improver",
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
    name: "Performance reviewer",
    picture: "shrimp",
    job: "perf-reviewer",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Simplifier",
    picture: "worm",
    job: "simplifier",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions: "",
  },
  {
    name: "Tester",
    picture: "rat",
    job: "tester",
    settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
    instructions:
      "Start a new emulator with `scripts/emulator --test-data`, then install the debug build.",
  },
  {
    ...first,
    picture: "duck",
    job: chatJob,
    settings: { orchestrator: "orca", account: "system", provider: "claude" },
  },
  {
    name: "Release planner",
    picture: "squirrel",
    job: chatJob,
    settings: { orchestrator: "orca", account: "system", provider: "claude" },
    instructions: "Say what is ready for the next release, and what blocks it.",
  },
];

export const bots = team.map((bot): Bot => ({
  ...bot,
  id: crypto.randomUUID(),
  sourceId: android,
  comments: canPost(bot.job),
}));

export const [assistant, planner] = bots.filter((b) => b.job === chatJob);

const shared: Suggestion["settings"] = {
  orchestrator: "paseo",
  account: "codex",
  provider: "codex",
  model: "demo-codex",
  reasoning: "low",
};

export const suggestions: Suggestion[] = profiles.map(({ id }) => ({
  sourceId: work + "/notes",
  job: id,
  settings:
    id === "investigator"
      ? {
          orchestrator: "paseo",
          account: "claude-personal",
          provider: "claude",
          model: "demo-claude",
          reasoning: "high",
        }
      : shared,
}));
