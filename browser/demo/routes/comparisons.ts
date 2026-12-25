import {
  type ComparisonStart,
  type KeptRequest,
} from "../../../shared/schema/comparisons.ts";
import { comparedCommit } from "../data/launches.ts";
import { type Call, type Route } from "../route.ts";
import { change } from "../state.ts";

export const comparisons: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    answer: (): ComparisonStart => ({ commit: comparedCommit, latest: true }),
  },
  {
    method: "POST",
    path: "/api/kept",
    answer({ value: { taskId, agentId } }: Call<KeptRequest>) {
      change((old) => {
        const { [taskId]: _, ...kept } = old.kept ?? {};
        return {
          ...old,
          kept: agentId ? { ...kept, [taskId]: agentId } : kept,
        };
      });
    },
  },
];
