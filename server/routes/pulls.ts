import { quietRequest } from "../../shared/schema/pulls.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const pulls: Routes = ({ pulls }) => [
  {
    method: "POST",
    path: "/api/quiet",
    touches: "ducky",
    answer({ value }) {
      const parsed = quietRequest.safeParse(value);
      if (!parsed.success)
        return refuse(
          400,
          "Refresh the dashboard, then choose the pull request.",
        );
      pulls.hide(parsed.data.url, parsed.data.updatedAt);
      return ok();
    },
  },
];
