// Where a workflow is, in a few words.
import { type StepId } from "../shared/schema/workflows.ts";
import { type Stopped, type Turn, type Waiting } from "./workflows.ts";

export const wait = (step: StepId, note?: string, you?: true): Waiting => ({
  ...{ kind: "waiting", step, note },
  ...(you && { you }),
});

export const stop = (step: StepId, reason: string): Stopped => ({
  ...{ kind: "stopped", step, reason },
});

// Whether an agent can still do something in this turn. Its tool can hide it for a moment.
export const isAtWork = (turn: Turn) =>
  turn.kind === "working" ||
  (turn.kind === "unsure" && !turn.rested) ||
  (turn.kind === "lost" && !!turn.hidden && !turn.gone);
