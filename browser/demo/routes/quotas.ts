import { quotaRequest } from "../../../shared/schema/quotas.ts";
import { quotas as known } from "../data/quotas.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { settle } from "../starts.ts";
import { change } from "../state.ts";

export const quotas: Route[] = [
  { method: "GET", path: "/api/quotas", answer: () => known },
  {
    method: "POST",
    path: "/api/quotas",
    answer({ value }: Call) {
      const { data: request } = quotaRequest.safeParse(value);
      if (!request) throw new Refusal(400, "Check the limit, then save again.");
      known.limit = request.limit;
      change(settle);
    },
  },
];
