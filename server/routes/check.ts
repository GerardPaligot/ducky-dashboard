import { checkPath } from "../../shared/final.ts";
import { verdict } from "../../shared/schema/checks.ts";
import { type Access } from "../access.ts";
import { type Routes } from "../route.ts";
import {
  describeCheck,
  howToAnswer,
  receiveVerdict,
  showImage,
} from "../verdicts.ts";

const access: Access = { only: "check" };

// All that the agent of a final check can do in Ducky. A new right is a new line here,
// and needs a decision of the owner.
export const check: Routes = (ducky) => [
  {
    method: "GET",
    path: checkPath,
    access,
    answer: ({ check }) => describeCheck(ducky, check!),
  },
  // The owner asked that a check can use the images of the test.
  {
    method: "GET",
    path: checkPath + "/screenshots/:id",
    access,
    answer: ({ check, params }) => showImage(ducky, check!, params.id),
  },
  {
    method: "POST",
    path: checkPath,
    access,
    answer({ check, value }) {
      const { data, error } = verdict.safeParse(value);
      if (data) return receiveVerdict(ducky, check!, data);
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this answer. Correct it and send it again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToAnswer,
        },
      };
    },
  },
];
