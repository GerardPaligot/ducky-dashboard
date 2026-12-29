import { isWritten } from "../shared/tasks.ts";
import {
  type Run,
  type RunState,
  type StepId,
} from "../shared/schema/workflows.ts";
import { refuse } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { type Next } from "./workflows-types.ts";

// Since when this step waits for a place, and what held it back.
export const queueAt = ({ state }: Pick<Run, "state">, step: StepId) =>
  state.kind === "waiting" && state.step === step ? state.queue : undefined;

export function withTime(next: Next): RunState {
  if (next.kind === "ready") return { ...next, at: new Date().toISOString() };
  const { blocked: _, launch: __, onlyYou: ___, ...state } = next;
  return state.kind === "waiting"
    ? state
    : { ...state, at: new Date().toISOString() };
}

export const noWork =
  "The agent has no work to send. Read its answer, or open the pull request.";

// For work that stays on this Mac.
export const noWorkHere = "The agent has no work to finish. Read its answer.";

export const restoredHere =
  "Ducky was restored from a copy, so it starts nothing more for this task by itself. Look at its agents, then choose Resume.";

export const goneFrom = (tool: string) => `Its agent is no longer in ${tool}.`;

export const listed = (files: string[]) => {
  const more = files.length - 3;
  const names = files.slice(0, 3).join(", ");
  return more > 0
    ? `${names} and ${more} other ${more === 1 ? "file" : "files"}`
    : names;
};

// How long the facts can be trusted. The Mac can also sleep before the start.
export const fresh = 60_000;

// The owner wrote this task in Ducky, so nothing else completes it.
export const endTask = (stores: Stores, { taskId }: Run) => {
  if (taskId && isWritten(taskId)) stores.written.finish(taskId);
};

export const changed = () =>
  refuse(409, "This workflow changed. Check it again.");
