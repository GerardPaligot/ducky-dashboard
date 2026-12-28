import { blockPath } from "../../shared/blocked.ts";
import { unblocking } from "../../shared/schema/blocks.ts";
import { type Access } from "../access.ts";
import { describeBlock, howToUnblock, receiveAnswer } from "../blocks.ts";
import { type Routes } from "../route.ts";

const access: Access = { only: "block" };

// All that the agent that looks at a blocked one can do in Ducky. A new right is a new line
// here, and needs a decision of the owner.
export const blocked: Routes = (ducky) => [
  {
    method: "GET",
    path: blockPath,
    access,
    answer: ({ block }) => describeBlock(ducky, block!),
  },
  {
    method: "POST",
    path: blockPath,
    access,
    answer({ block, value }) {
      const { data, error } = unblocking.safeParse(value);
      if (data) return receiveAnswer(ducky, block!, data);
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this answer. Correct it and send it again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToUnblock,
        },
      };
    },
  },
];
