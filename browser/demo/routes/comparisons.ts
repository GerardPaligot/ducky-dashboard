import {
  type ComparisonStart,
  type KeptRequest,
} from "../../../shared/schema/comparisons.ts";
import { repository } from "../data/basics.ts";
import { comparedCommit } from "../data/launches.ts";
import { type Call, type Route } from "../route.ts";
import { change } from "../state.ts";
import { projectOf } from "./projects.ts";

export const comparisons: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    answer: ({ params }): ComparisonStart => ({
      commit: comparedCommit,
      latest: true,
      base: projectOf(params.id).repository === repository ? "develop" : "main",
    }),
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
