import { type FinishedRequest } from "../../../shared/schema/progress.ts";
import { type Call, type Route } from "../route.ts";
import { change } from "../state.ts";

// The `updatedAt` of each agent when it was marked.
export const marks = new Map<string, string>();

export const finished: Route[] = [
  {
    method: "POST",
    path: "/api/finished",
    answer({ value }: Call<FinishedRequest>) {
      if (value.finished) marks.set(value.agentId, value.updatedAt);
      else marks.delete(value.agentId);
      change((old) => ({ ...old }));
    },
  },
];
