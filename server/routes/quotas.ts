import { ok, type Routes } from "../route.ts";

export const quotas: Routes = ({ quotaReader }) => [
  {
    method: "GET",
    path: "/api/quotas",
    async answer() {
      await quotaReader.refresh();
      return ok(quotaReader.show());
    },
  },
];
