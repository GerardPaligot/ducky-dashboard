import { comparisonPath } from "../../shared/bug-tests.ts";
import {
  bugTestRequest,
  sentComparison,
} from "../../shared/schema/bug-tests.ts";
import { type Access } from "../access.ts";
import {
  describeComparison,
  howToCompare,
  receiveComparison,
} from "../bug-tests-answers.ts";
import { refuse, type Routes } from "../route.ts";
import { unreadable } from "./review.ts";

const access: Access = { only: "compare" };

export const bugTests: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/bug-tests",
    answer: ({ query }) =>
      ducky.bugTestEngine.show(
        query.get("project") ?? "",
        query.get("bot") ?? "",
      ),
  },
  {
    method: "POST",
    path: "/api/bug-tests",
    answer({ value }) {
      const parsed = bugTestRequest.safeParse(value);
      return parsed.success
        ? ducky.bugTestEngine.handle(parsed.data)
        : refuse(400, "Check the change of the bot, then try again.");
    },
  },
  // All that the agent that compares can do in Ducky. A new right is a new line here, and
  // needs a decision of the owner.
  {
    method: "GET",
    path: comparisonPath,
    access,
    answer: ({ compare }) => describeComparison(ducky, compare!),
  },
  {
    method: "POST",
    path: comparisonPath,
    access,
    answer({ compare, value }) {
      const { data, error } = sentComparison.safeParse(value);
      return data
        ? receiveComparison(ducky, compare!, data)
        : unreadable(error, howToCompare);
    },
  },
];
