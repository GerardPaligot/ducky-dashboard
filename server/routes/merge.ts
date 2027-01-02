import { mergeRequest } from "../../shared/schema/merges.ts";
import { pullUrl } from "../../shared/schema/pulls.ts";
import { mergeFor, offerFor } from "../merge.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const merge: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/merge",
    async answer({ query }) {
      const { data } = pullUrl.safeParse(query.get("url"));
      if (!data)
        return refuse(
          400,
          "Refresh the dashboard, then choose the pull request.",
        );
      try {
        return ok(await offerFor(ducky, data, query.get("project")));
      } catch (error) {
        // It can already be merged, which the page does not know yet.
        ducky.changed(ducky.touchOf({ path: "/api/merge" }, { value: data }));
        throw error;
      }
    },
  },
  {
    method: "POST",
    path: "/api/merge",
    async answer({ value }) {
      const { data } = mergeRequest.safeParse(value);
      if (!data) return refuse(400, "Open the confirmation again.");
      return mergeFor(ducky, data, { by: "owner" });
    },
  },
];
