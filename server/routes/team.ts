import { copyRequest } from "../../shared/schema/team.ts";
import { refuse, type Routes } from "../route.ts";
import { copyTeam } from "../team.ts";

export const team: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/team/copy",
    async answer(call) {
      const parsed = copyRequest.safeParse(call.value);
      if (!parsed.success)
        return refuse(
          400,
          "Check the choices of these bots, then try again. If this page was open since before an update of Ducky, refresh it first.",
        );
      // Nothing is copied when it throws.
      call.failure =
        "Ducky could not copy these bots, and changed nothing. Try again.";
      return copyTeam(ducky, parsed.data);
    },
  },
];
