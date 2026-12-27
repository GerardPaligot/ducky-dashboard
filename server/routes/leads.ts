import { leadPath } from "../../shared/chat.ts";
import { proposal } from "../../shared/schema/roadmaps.ts";
import { type Access } from "../access.ts";
import { describeProject, howToPropose, receivePlan } from "../leads.ts";
import { type Routes } from "../route.ts";

const access: Access = { only: "lead" };

// All that the lead of a project can do in Ducky. A new right is a new line here, and
// needs a decision of the owner.
export const leads: Routes = (ducky) => [
  {
    method: "GET",
    path: leadPath,
    access,
    answer: ({ lead }) => describeProject(ducky, lead!),
  },
  {
    method: "POST",
    path: leadPath,
    access,
    answer({ lead, value }) {
      const { data, error } = proposal.safeParse(value);
      if (data) return receivePlan(ducky, lead!, data);
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this plan. The owner does not see it.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToPropose,
        },
      };
    },
  },
];
