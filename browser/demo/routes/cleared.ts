import {
  findCleared,
  launchStarts,
  publicationStarts,
  withCleared,
  type Start,
} from "../../../shared/cleared.ts";
import {
  type Clearing,
  type ShowRequest,
} from "../../../shared/schema/cleared.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";

const clearings = new Map<string, Clearing>();

// The runs from outside a project, which are not in the assignments.
export const runs: Start[] = [];

export function clear(data: Snapshot) {
  const assignments = data.assignments ?? [];
  const found = findCleared({ ...data, assignments }, [
    ...launchStarts(assignments, data.projects ?? []),
    ...publicationStarts(data.publications ?? []),
    ...runs,
  ]);
  for (const next of found) {
    const old = clearings.get(next.agentId);
    if (!old || next.at > old.at) clearings.set(next.agentId, next);
  }
  return withCleared(data.agents, [...clearings.values()]);
}

export const cleared: Route[] = [
  {
    method: "POST",
    path: "/api/show-again",
    answer({ value: { agentId } }: Call<ShowRequest>) {
      clearings.set(agentId, { agentId, at: ago(0), reason: null });
      changed();
    },
  },
];
