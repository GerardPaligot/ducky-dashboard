import { showRequest } from "../../shared/schema/cleared.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const cleared: Routes = ({ cleared }) => [
  {
    method: "POST",
    path: "/api/show-again",
    touches: "ducky",
    answer({ value }) {
      const { data } = showRequest.safeParse(value);
      if (!data)
        return refuse(400, "Refresh the dashboard, then choose the agent.");
      cleared.showAgain(data.agentId);
      return ok();
    },
  },
];
