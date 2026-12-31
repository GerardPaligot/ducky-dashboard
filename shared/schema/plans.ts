import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { always, approvedLaunch } from "./launch.ts";
import { queue } from "./limits.ts";
import { taskId } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

// What a planned agent waits for. The pull request is in the project's repository.
export const condition = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("agent"), id: resourceId }),
  z.strictObject({ type: z.literal("pr"), number: z.int().positive() }),
  z.strictObject({ type: z.literal("task"), id: taskId }),
]);

export type Condition = z.infer<typeof condition>;

export const planState = z.discriminatedUnion("kind", [
  // The note says what else holds it back, such as a source that does not answer.
  z.object({
    kind: z.literal("waiting"),
    note: text.optional(),
    // Present once only a place is missing.
    queue: queue.optional(),
    // Until when an account that is almost used held it back. That time does not count in
    // the 14 days.
    heldUntil: z.iso.datetime().optional(),
  }),
  // It needs the owner. Nothing was started. With `asks`, somebody is on its task, and
  // the owner chooses.
  z.object({
    kind: z.literal("stopped"),
    reason: text,
    asks: z.literal(true).optional(),
    // What it waited for in another plan can no longer happen.
    lost: z.literal(true).optional(),
    // As above, for when the owner chooses to wait.
    heldUntil: z.iso.datetime().optional(),
  }),
  // An agent may have started, so it must never start again.
  z.object({ kind: z.literal("unconfirmed"), reason: text }),
]);

export type PlanState = z.infer<typeof planState>;

export const plan = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  // The title of its task or pull request.
  title: text,
  // The title of what it waits for.
  awaited: text,
  condition,
  // The tool of the agent that it waits for.
  awaitedIn: orchestratorId.optional(),
  request: approvedLaunch,
  always,
  // The reviewers that the owner turned on by hand. A rule can still skip them.
  byHand: always,
  // The tasks of its pull request when it was planned, because one that closed is in
  // no list any more. Older plans do not have them.
  taskIds: z.array(taskId).optional(),
  createdAt: z.iso.datetime(),
  // The owner chose to wait until nobody works on its task.
  afterOthers: z.literal(true).optional(),
  state: planState,
});

export type Plan = z.infer<typeof plan>;

export const planRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    ...{ request: approvedLaunch, always, byHand: always },
    condition,
    // The plan that this one takes the place of.
    replaces: z.uuid().optional(),
  }),
  z.strictObject({ type: z.literal("start"), id: z.uuid() }),
  // For one that asks. It starts once nobody works on its task.
  z.strictObject({ type: z.literal("wait"), id: z.uuid() }),
  z.strictObject({ type: z.literal("cancel"), id: z.uuid() }),
  z.strictObject({ type: z.literal("pause"), paused: z.boolean() }),
]);

export type PlanRequest = z.infer<typeof planRequest>;
