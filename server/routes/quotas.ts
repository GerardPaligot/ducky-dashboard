import { quotaRequest } from "../../shared/schema/quotas.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const quotas: Routes = ({ quotaReader, quotas }) => [
  {
    method: "GET",
    path: "/api/quotas",
    async answer() {
      await quotaReader.refresh();
      return ok(quotas.get());
    },
  },
  {
    method: "POST",
    path: "/api/quotas",
    answer({ value }) {
      const parsed = quotaRequest.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Check the limit, then save again.");
      quotas.setLimit(parsed.data.limit);
      return ok();
    },
  },
];
