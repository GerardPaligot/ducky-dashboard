import { planRequest } from "../../shared/schema/plans.ts";
import { refuse, type Routes } from "../route.ts";

export const plans: Routes = ({ planner }) => [
  {
    method: "POST",
    path: "/api/plans",
    answer({ value }) {
      const parsed = planRequest.safeParse(value);
      return parsed.success
        ? planner.handle(parsed.data)
        : refuse(400, "Check the plan and its condition.");
    },
  },
];
