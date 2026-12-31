import { z } from "zod";
import { text } from "./basics.ts";
import { profiles } from "./profiles.ts";
import { taskId } from "./tasks.ts";

// How long the steps at work take, and since when each workflow waits. The page moves the
// time by itself, so these are only the facts.

const at = z.iso.datetime();
const ms = z.number().min(0);

export const usualTime = z.object({ from: ms, to: ms });

export type UsualTime = z.infer<typeof usualTime>;

const working = z.object({
  // The request ID of the first launch of the step.
  id: text,
  taskId: taskId.optional(),
  runId: z.uuid().optional(),
  botId: z.uuid().optional(),
  use: z.enum(profiles.map((p) => p.id)),
  startedAt: at,
  // How long it waited for answers until now, inside a turn or between two. Not work.
  asked: ms,
  // It waits inside its turn for the owner.
  waitsSince: at.optional(),
  // Absent below 20 earlier steps.
  usual: usualTime.optional(),
});

export type Working = z.infer<typeof working>;

const wait = z.object({
  runId: z.uuid(),
  for: z.enum(["you", "ci", "place", "task"]),
  since: at,
});

export const stepTimes = z.object({
  working: z.array(working),
  waits: z.array(wait),
});

export type StepTimes = z.infer<typeof stepTimes>;
