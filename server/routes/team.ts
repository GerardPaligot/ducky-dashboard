import { teamRequest } from "../../shared/schema/team.ts";
import { refuse, type Routes } from "../route.ts";
import { changeTeam } from "../team.ts";

export const team: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/team",
    async answer(call) {
      const parsed = teamRequest.safeParse(call.value);
      if (!parsed.success)
        return refuse(
          400,
          "Check your choices, then try again. If this page was open since before an update of Ducky, refresh it first.",
        );
      // Everything is saved together, or nothing.
      call.failure =
        "Ducky could not save this, and changed nothing in any project. Try again.";
      return changeTeam(ducky, parsed.data);
    },
  },
];
