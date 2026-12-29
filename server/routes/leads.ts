import { leadPath } from "../../shared/chat.ts";
import { proposal } from "../../shared/schema/roadmaps.ts";
import { hasCode } from "../../shared/tasks.ts";
import { type Access } from "../access.ts";
import { describeProject, howToPropose, receivePlan } from "../leads.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { notEarlyIn } from "../roadmaps-shape.ts";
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
      const project = ducky.projects
        .list()
        .find((p) => p.id === lead!.projectId);
      const { sourceId = "" } = project ?? {};
      const automatic = mergesItself(sourceId, {
        bots: ducky.bots.list(),
        workflows: {
          ...{ saved: ducky.workflows.list(), runs: [] },
          merging: ducky.checks.merging(),
        },
      });
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this plan. The owner does not see it.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToPropose(
            ...([automatic, false, !!project && !hasCode(project)] as const),
            project && notEarlyIn(project, ducky),
          ),
        },
      };
    },
  },
];
