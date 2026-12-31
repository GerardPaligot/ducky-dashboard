import { z } from "zod";
import { text } from "./basics.ts";
import { mergeDays } from "./merge-days.ts";
import { profiles } from "./profiles.ts";
import { taskId } from "./tasks.ts";

const count = z.number().int().min(0);

// They have very different prices, so they are never added up before the price.
export const tokens = z.object({
  input: count,
  output: count,
  cacheRead: count,
  cacheWrite: count,
});

export type Tokens = z.infer<typeof tokens>;

export const cost = z.object({
  tokens,
  // In dollars, at the price of the API. Absent when no part of it has a known price.
  amount: z.number().min(0).optional(),
  // Something is missing: the price of a model, or a record that cannot be read.
  partial: z.literal(true).optional(),
  // The tokens without a price, the most first. `speed` means that the model has a price,
  // but not at the speed of these requests.
  unpriced: z
    .array(
      z.object({
        model: text,
        tokens: count,
        speed: z.literal(true).optional(),
      }),
    )
    .optional(),
});

export type Cost = z.infer<typeof cost>;

// What an agent did: the use of its launch, or the message that asks for the pull request.
export const costStep = z.enum(["publish", ...profiles.map((p) => p.id)]);

export type CostStep = z.infer<typeof costStep>;

// Absent means unknown, never 0.
const context = {
  // The most tokens that one request sent to the model.
  largest: count.optional(),
  // How many times the conversation was made shorter.
  compactions: z.number().min(0).optional(),
};

// One agent in a task, with the agents that it started itself.
export const agentCost = z.object({
  agentId: text,
  // Absent for an agent that no bot started.
  botId: z.uuid().optional(),
  steps: z.array(costStep).min(1),
  models: z.array(text),
  // How many agents it started itself.
  started: count,
  // Absent when its records cannot be read. The page then says "Unknown", never 0.
  cost: cost.optional(),
  ...context,
});

export type AgentCost = z.infer<typeof agentCost>;

export const taskCosts = z.object({
  total: cost,
  agents: z.array(agentCost),
});

export type TaskCosts = z.infer<typeof taskCosts>;

const taskCost = z.object({ taskId, cost });

const botCost = z.object({
  // Absent for the agents that no bot started.
  botId: z.uuid().optional(),
  // Without an amount and tokens, nothing of it could be read.
  cost,
  // How many launches, messages and conversations used something.
  times: count,
  // The median and the average of its agents, without those that are unknown.
  ...context,
});

export type BotCost = z.infer<typeof botCost>;

// Merged tasks, with all that they cost. `average` is absent without such a task, or without
// a known price. It is `partial` when the cost of one of them is not complete. The real one
// can be higher or lower, because `average` leaves out a task without an amount.
const merged = z.object({
  count,
  average: z.number().optional(),
  partial: z.literal(true).optional(),
});

export type Merged = z.infer<typeof merged>;

// What is compared with the days before.
const compared = z.object({
  // The tasks whose pull request was merged in these days.
  merged,
  // Those that worked, the most expensive first.
  bots: z.array(botCost),
});

export const costPeriod = compared.extend({
  // Absent for everything that Ducky read.
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
  total: cost,
  // The five most expensive ones, the first one first.
  tasks: z.array(taskCost).max(5),
  // The same merged tasks: those whose code followed an approved design, and the others.
  designs: z.object({ with: merged, without: merged }),
  // The conversations of the project, which are in no task. Absent without one.
  chats: cost.optional(),
  // As many days before them. Absent for everything.
  before: compared.optional(),
  // The merges of each day. Only for 7 and 30 days.
  mergeDays: mergeDays.optional(),
});

export type CostPeriod = z.infer<typeof costPeriod>;

export const projectCosts = z.object({
  periods: z.array(costPeriod),
  // Every merged task that has a cost, for its row in the project.
  merged: z.array(taskCost),
});

export type ProjectCosts = z.infer<typeof projectCosts>;
