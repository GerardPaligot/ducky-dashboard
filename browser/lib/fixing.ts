import { agentIdOf } from "../../shared/launches.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";

// How the corrections of a review in Ducky go, for the card of the task and for the list of
// its steps. No component decides any of this.
export type Fixing = {
  // The message can still wait for a place, or its agent can have ended without an answer.
  kind: "waiting" | "working" | "silent";
  // The findings of the message without an answer. It can still get more before it starts.
  count: number;
  // Those that came later, for the next message.
  queued: number;
};

const findings = (count: number) =>
  `${count} ${count === 1 ? "finding" : "findings"}`;

// Undefined when no finding waits for an answer or for a message.
export function fixingOf(
  { local, state }: ShownRun,
  { agents, assignments }: Pick<Snapshot, "agents" | "assignments">,
): Fixing | undefined {
  if (state.kind !== "waiting" || !["review", "fix"].includes(state.step))
    return;
  const last = local?.sends.at(-1);
  if (!last) return;
  const { correcting: count, queued } = local!;
  const launch = assignments?.find((a) => a.requestId === last);
  if (!launch)
    return count
      ? { kind: "waiting", count: count + queued, queued: 0 }
      : undefined;
  const agent = agents.find((a) => a.id === agentIdOf(launch));
  if (agent?.status === "running" || agent?.status === "waiting")
    return count || queued ? { kind: "working", count, queued } : undefined;
  // Without an open one, the next message goes out soon.
  return count ? { kind: "silent", count, queued } : undefined;
}

// What the card says after the name of who corrects.
export const fixingText = ({ count, kind }: Fixing) =>
  kind === "waiting"
    ? `has not started to correct ${findings(count)}`
    : kind === "silent"
      ? `has not answered ${findings(count)}`
      : count
        ? `corrects ${findings(count)}`
        : "is working";

// The findings that are not in that message.
export const queuedText = ({ count, kind, queued }: Fixing) =>
  queued
    ? `${queued} ${count ? "more " : ""}${queued === 1 ? "finding waits" : "findings wait"}${kind === "working" ? " until its turn ends" : ""}`
    : undefined;
