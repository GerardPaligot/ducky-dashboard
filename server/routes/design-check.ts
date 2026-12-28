import { approvePath } from "../../shared/approval.ts";
import { designVerdict } from "../../shared/schema/designs.ts";
import { type Access } from "../access.ts";
import {
  describeDesign,
  howToApprove,
  receiveDesignVerdict,
} from "../design-checks.ts";
import { type Routes } from "../route.ts";

const access: Access = { only: "design" };

// All that the Chief of Staff can do in Ducky while it reads a design. A new right is a new
// line here, and needs a decision of the owner.
export const designCheck: Routes = (ducky) => [
  {
    method: "GET",
    path: approvePath,
    access,
    answer: ({ design }) => describeDesign(ducky, design!),
  },
  {
    method: "POST",
    path: approvePath,
    access,
    answer({ design, value }) {
      const { data, error } = designVerdict.safeParse(value);
      if (data) return receiveDesignVerdict(ducky, design!, data);
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this answer. Correct it and send it again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToApprove,
        },
      };
    },
  },
];
