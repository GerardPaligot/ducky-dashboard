import { z } from "zod";
import { text } from "./basics.ts";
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
});

export type Cost = z.infer<typeof cost>;

// What an agent did: the use of its launch, or the message that asks for the pull request.
export const costStep = z.enum(["publish", ...profiles.map((p) => p.id)]);

export type CostStep = z.infer<typeof costStep>;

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
});

export type AgentCost = z.infer<typeof agentCost>;

export const taskCosts = z.object({
  total: cost,
  agents: z.array(agentCost),
});

export type TaskCosts = z.infer<typeof taskCosts>;

const taskCost = z.object({ taskId, cost });

export const costPeriod = z.object({
  days: z.union([z.literal(7), z.literal(30)]),
  total: cost,
  // The tasks whose pull request was merged in these days, with all that they cost.
  // `average` is absent without such a task, or without a known price. It is `partial` when
  // the cost of one of them is not complete, so the real one is higher.
  merged: z.object({
    count,
    average: z.number().optional(),
    partial: z.literal(true).optional(),
  }),
  // The five most expensive ones, the first one first.
  tasks: z.array(taskCost).max(5),
  // The most expensive first. Without an ID, the agents that no bot started.
  bots: z.array(z.object({ botId: z.uuid().optional(), cost })),
  steps: z.array(z.object({ step: costStep, cost })),
  // The conversations of the project, which are in no task. Absent without one.
  chats: cost.optional(),
});

export type CostPeriod = z.infer<typeof costPeriod>;

export const projectCosts = z.object({
  periods: z.array(costPeriod),
  // Every merged task that has a cost, for its row in the project.
  merged: z.array(taskCost),
});

export type ProjectCosts = z.infer<typeof projectCosts>;
