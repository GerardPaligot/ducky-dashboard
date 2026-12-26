import { type Design } from "../shared/schema/designs.ts";
import { type Projects } from "./services.ts";
import { type Stores } from "./storage/index.ts";

// How the design step ended. A crash can come between a decision and the start of the
// builder, and then nobody decided.
export const decisionOn = (
  { build, end }: Design,
  projects: Pick<Projects, "assignment">,
) =>
  end?.kind === "stopped" || projects.assignment(build.requestId)
    ? end
    : undefined;

// The designs of the linked projects that nobody decided about.
export function undecided({
  designs,
  projects,
}: Pick<Stores, "designs" | "projects">) {
  const linked = new Set(projects.list().map((p) => p.id));
  return designs
    .latest()
    .filter((d) => linked.has(d.projectId) && !decisionOn(d, projects));
}
