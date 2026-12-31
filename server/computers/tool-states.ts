import { type ComputerId } from "../../shared/places.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";

// Whether each agent tool of another computer answers, while its connection is good. Only
// this decides between "slow" and "does not answer".

// A question to a tool. A later one has a higher step.
export type Asked = { step: number };

export type ToolState =
  | { kind: "answers" }
  // Its answer is late, which says nothing about its agents.
  | { kind: "slow" }
  // It failed, or gave no answer for too long.
  | { kind: "silent"; reason: string; since: string };

const patience = 120_000;

type Known = {
  // The newest question that got an answer.
  answered: number;
  // When the first late question since then was late.
  waiting?: number;
  failure?: { step: number; reason: string; since: string };
};

export function createToolStates({
  lastAt,
  nameOf,
}: {
  // When this tool last gave its list.
  lastAt: (tool: OrchestratorId, id: ComputerId) => string | undefined;
  nameOf: (id: ComputerId) => string;
}) {
  let step = 0;
  const all = new Map<string, Known>();
  function knownOf(tool: OrchestratorId, id: ComputerId) {
    const key = `${tool} ${id}`;
    const known = all.get(key) ?? { answered: 0 };
    all.set(key, known);
    return known;
  }
  return {
    begin: (): Asked => ({ step: ++step }),
    heard(tool: OrchestratorId, id: ComputerId, asked: Asked) {
      const known = knownOf(tool, id);
      known.answered = Math.max(known.answered, asked.step);
      // Any answer proves that it answers, also an older one.
      known.waiting = undefined;
      if (known.failure && known.failure.step < asked.step)
        known.failure = undefined;
    },
    // Ducky stopped waiting for it. Its answer can still come.
    late(tool: OrchestratorId, id: ComputerId, asked: Asked) {
      const known = knownOf(tool, id);
      if (asked.step < known.answered) return;
      known.waiting ??= Date.now();
    },
    // It said clearly that it cannot answer.
    failed(tool: OrchestratorId, id: ComputerId, asked: Asked, reason: string) {
      const known = knownOf(tool, id);
      if (asked.step < known.answered) return;
      const since =
        known.failure?.since ?? lastAt(tool, id) ?? new Date().toISOString();
      known.failure = { step: asked.step, reason, since };
      known.waiting = undefined;
    },
    // Its connection is lost, whose own state says enough.
    forget(tool: OrchestratorId, id: ComputerId) {
      const known = knownOf(tool, id);
      known.waiting = known.failure = undefined;
    },
    of(tool: OrchestratorId, id: ComputerId): ToolState {
      const { failure, waiting } = knownOf(tool, id);
      if (failure)
        return {
          ...{ kind: "silent", reason: failure.reason },
          since: failure.since,
        };
      if (waiting === undefined) return { kind: "answers" };
      if (Date.now() - waiting < patience) return { kind: "slow" };
      return {
        kind: "silent",
        reason: `${orchestratorNames[tool]} on ${nameOf(id)} does not answer.`,
        since: lastAt(tool, id) ?? new Date(waiting).toISOString(),
      };
    },
  };
}
