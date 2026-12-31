import { costOf } from "../../../shared/costs.ts";
import {
  type AgentCost,
  type Cost,
  type CostStep,
} from "../../../shared/schema/costs.ts";
import { type Provider } from "../../../shared/schema/tools.ts";
import { ago } from "./basics.ts";
import { reviewer, runs } from "./checks.ts";
import { bots, gardener, project as plants } from "./roadmaps.ts";
import { designer, reviewers, writer } from "./workflows.ts";

// What one launch used. An agent with several launches has several of these.
export interface Work {
  projectId: string;
  // Absent for a conversation of the project.
  taskId?: string;
  agentId: string;
  // Its request ID. Without one, it is a launch of its own.
  launch?: string;
  botId?: string;
  step: CostStep;
  at: string;
  chat?: true;
  model?: string;
  // How many agents it started itself.
  started?: number;
  // Absent when its record cannot be read.
  cost?: Cost;
}

// Ducky cannot read what the agents of another tool used.
export const modelOf: Record<Provider, string> = {
  claude: "claude-sonnet-5-6",
  codex: "gpt-6.2-sol",
  antigravity: "gemini-4-neon",
};

// As most agents do, it reads much more from the cache than it writes. `size` is how much
// it worked.
export const used = (model: string, size: number, days = 0): Cost =>
  costOf({
    model,
    at: ago(days * 1440),
    input: Math.round(size * 9_000),
    output: Math.round(size * 21_000),
    cacheRead: Math.round(size * 2_900_000),
    cacheWrite: Math.round(size * 140_000),
    cacheWriteLong: 0,
  });

const asking = runs[1];
const botanist = bots.find((b) => b.name === "Botanist")!;

// The other agents of a task that needs the owner. Their conversations are gone, and one
// could not be read before that. The price of a model is not known.
const others: Work[] = [
  {
    ...{ projectId: plants.id, taskId: asking.taskId, at: ago(0) },
    ...{ agentId: "demo-past-review", botId: reviewer.id, step: "reviewer" },
    model: "demo-fast",
    cost: used("demo-fast", 2),
  },
  {
    ...{ projectId: plants.id, taskId: asking.taskId, at: ago(0) },
    ...{ agentId: "demo-past-cause", step: "investigator" },
  },
];

// The tasks that were merged before, whose agents and worktrees are gone. Ducky does not
// list the first one any more. One without a size was gone before Ducky could read it.
const past = (
  [
    [plants.id, "example/plants#71", gardener.id, 2, 9],
    [plants.id, "example/plants#81", gardener.id, 3, 6],
    [plants.id, "example/plants#72", botanist.id, 5, 3],
    [plants.id, "example/plants#73", gardener.id, 9, 7],
    [plants.id, "example/plants#74", botanist.id, 12, 2],
    [plants.id, "example/plants#75", gardener.id, 15, undefined],
    ["recipes", "example/recipes#30", writer.id, 11, 8],
    ["recipes", "example/recipes#29", writer.id, 21, 3],
    ["notes", "example/notes#9", undefined, 4, 2],
  ] as const
).flatMap(([projectId, taskId, botId, days, size]): Work[] => {
  const checker =
    projectId === plants.id
      ? reviewer.id
      : projectId === "recipes"
        ? reviewers[0].id
        : undefined;
  const parts = [
    [botId, "auto", size],
    [checker, "reviewer", size && size / 4],
  ] as const;
  return parts.map(([by, step, size]) => ({
    ...{ projectId, taskId, botId: by, step, at: ago(days * 1440) },
    agentId: `demo-past-${taskId}-${step}`,
    ...(size && {
      model: modelOf.claude,
      cost: used(modelOf.claude, size, days),
    }),
  }));
});

// One of them started with a design.
const designed: Work = {
  ...{ projectId: "recipes", taskId: "example/recipes#29", at: ago(21 * 1440) },
  ...{ agentId: "demo-past-design", botId: designer.id, step: "architect" },
  model: modelOf.claude,
  cost: used(modelOf.claude, 1, 21),
};

export const works = [...others, ...past, designed];

type Context = Pick<AgentCost, "compactions" | "largest">;

const contexts: Record<string, Context> = {
  // It worked for so long that its conversation was made shorter.
  ["demo-" + asking.id]: { largest: 372_000, compactions: 2 },
  // Antigravity does not say its compactions.
  "demo-downloads-b": { largest: 118_000 },
  // An old record, from before Ducky counted the compactions, that is gone.
  "demo-past-review": { largest: 140_000 },
};

// The context of an agent. Its compactions are those of its first launch.
export function contextAt(
  { agentId, cost, step, taskId }: Work,
  isFirst: boolean,
): Context {
  if (!cost) return {};
  const checks = step === "final-checker" && taskId === asking.taskId;
  const { compactions, largest } = contexts[agentId] ?? {
    ...{ largest: checks ? 96_000 : 140_000, compactions: 0 },
  };
  return { largest, compactions: isFirst ? compactions : compactions && 0 };
}

// The author of this task started two agents itself.
export const startedBy: Record<string, number> = { ["demo-" + asking.id]: 2 };

// The conversations of the projects.
export const talkSize = 1.5;
