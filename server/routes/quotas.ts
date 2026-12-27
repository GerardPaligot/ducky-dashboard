import { ok, type Routes } from "../route.ts";

export const quotas: Routes = ({ quotaReader, quotas }) => [
  {
    method: "GET",
    path: "/api/quotas",
    async answer() {
      await quotaReader.refresh();
      return ok(quotas.get());
    },
  },
];
