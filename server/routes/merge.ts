import { mergeRequest } from "../../shared/schema/merges.ts";
import { pullUrl } from "../../shared/schema/pulls.ts";
import { merge as send, offerMerge } from "../merge.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const merge: Routes = ({ changed, merges, services, worktreeCheck }) => [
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
        return ok(await offerMerge(services, merges, data));
      } catch (error) {
        // It can already be merged, which the page does not know yet.
        changed();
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
      await send(services, merges, data);
      // In the background, because it takes long.
      worktreeCheck.changed();
      return ok();
    },
  },
];
