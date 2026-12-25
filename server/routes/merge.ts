import { mergeRequest } from "../../shared/schema/merges.ts";
import { pullUrl } from "../../shared/schema/pulls.ts";
import { merge as send, offerMerge } from "../merge.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const merge: Routes = ({ merges, services }) => [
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
      return ok(await offerMerge(services, merges, data));
    },
  },
  {
    method: "POST",
    path: "/api/merge",
    async answer({ value }) {
      const { data } = mergeRequest.safeParse(value);
      if (!data) return refuse(400, "Open the confirmation again.");
      await send(services, merges, data);
      return ok();
    },
  },
];
