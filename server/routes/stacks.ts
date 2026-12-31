import { codeName } from "../../services/index.ts";
import { launchBranch } from "../../shared/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  type CanStack,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { type Context } from "../context.ts";
import { notInDucky } from "../messages.ts";
import { branchOf, defaultBranch } from "../orchestrators/index.ts";
import { ok, refuse, type Answer, type Routes } from "../route.ts";
import { rootAt } from "../located.ts";

type Ducky = Pick<Context, "projects" | "services" | "workflows">;

// Whether the pull request of an early task can open on the one before it, from an answer of
// now.
async function check(
  { projects, services, workflows }: Ducky,
  project: DuckyProject,
): Promise<CanStack> {
  const { repository, sourceId } = project;
  const no = (why: string) => ({ can: false as const, why });
  const stacks = services.stacksOf(repository);
  if (!stacks) return no(`Only for a project on ${codeName()}.`);
  if (workflows.placeOf(sourceId).in !== "ducky")
    return no("Only when the bots review in Ducky first.");
  try {
    if (!(await stacks.has(repository)))
      return no(`${codeName()} does not offer stacks in this repository.`);
    const base = await defaultBranch(services.git, rootAt(projects, project));
    if (!base) throw Error("no default branch");
    const rules = await Promise.all(
      [branchOf(base), launchBranch("early")].map((branch) =>
        stacks.rules(repository, branch),
      ),
    );
    return rules.some((r) => r.signed)
      ? no(
          "A rule of this repository requires signed commits, and an update can remove the signature.",
        )
      : { can: true };
  } catch {
    return { ...no("Ducky could not check this repository."), failed: true };
  }
}

const projectAt = ({ projects }: Ducky, sourceId: string | null) =>
  projects.enabled().has(sourceId ?? "")
    ? projects.list().find((p) => p.sourceId === sourceId)
    : undefined;

// The choice of the owner. Only the second one needs a check.
export async function setStacking(
  ducky: Ducky,
  { on, sourceId }: Extract<WorkflowRequest, { type: "stacking" }>,
): Promise<Answer> {
  const project = projectAt(ducky, sourceId);
  if (!project) return refuse(403, notInDucky);
  const found = on ? await check(ducky, project) : undefined;
  if (found && !found.can)
    return refuse(409, found.failed ? found.why + " Try again." : found.why);
  ducky.workflows.setStacking(sourceId, on);
  return ok();
}

export const stacks: Routes = (ducky) => [
  {
    // Only the line of the workflow that is open asks for it.
    method: "GET",
    path: "/api/stacks",
    async answer({ query }) {
      const project = projectAt(ducky, query.get("sourceId"));
      return project
        ? ok(await check(ducky, project))
        : refuse(403, notInDucky);
    },
  },
];
