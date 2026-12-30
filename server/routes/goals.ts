import { goalRequest } from "../../shared/schema/goals.ts";
import { correctGoal } from "../goals.ts";
import { refuse, type Routes } from "../route.ts";

export const goals: Routes = (ducky) => [
  {
    // The owner says that a bot understood something else.
    method: "POST",
    path: "/api/goals",
    answer({ value }) {
      const { data } = goalRequest.safeParse(value);
      return data
        ? correctGoal(ducky, data)
        : refuse(400, "Write what you meant.");
    },
  },
];
