// The repair of a default branch, before it starts.
import { codeName } from "../services/index.ts";
import { repairOf, repairsSince } from "../shared/health.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Health } from "../shared/schema/health.ts";
import { toolErrors } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { type Projects, type Services } from "./services.ts";
import { explain } from "./sources/problems.ts";
import { type Workflows } from "./storage/workflows.ts";
import { rootOfWork } from "./located.ts";

// The default branch as the code service has it now, if it is still broken at this
// commit.
export async function readBroken(
  { readHealth }: Pick<Services, "readHealth">,
  repository: string,
  commit: string,
): Promise<Health> {
  const health = await readHealth(repository, "fresh").catch(
    (error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read the checks of the default branch. " +
          explain(codeName(repository), error),
      );
    },
  );
  if (health?.state.kind !== "broken" || health.commit !== commit)
    throw new Refusal(
      409,
      "The default branch changed since you opened this. Refresh the page and check it again.",
    );
  return health;
}

// Why no other repair can start. Only a pull request that the code service says is closed
// or merged counts as gone.
export async function whyRepaired(
  { git, readOutcomes }: Pick<Services, "git" | "readOutcomes">,
  projects: Projects,
  workflows: Pick<Workflows, "run" | "runs">,
  catalog: Catalog,
  health: Health,
): Promise<string | undefined> {
  const work = {
    agents: catalog.agents,
    assignments: projects.allAssignments(),
    projects: projects.all(),
    errors: toolErrors(catalog),
  };
  const readPulls = async ({
    projectId,
    requestId,
  }: ReturnType<typeof repairsSince>[number]) => {
    const branch = launchBranch(requestId);
    const known = workflows.run(requestId)?.pull;
    const project = work.projects.find((p) => p.id === projectId)!;
    const root = rootOfWork(projects, project, requestId);
    // The tool can add a number to the name.
    const items = known
      ? [known.number]
      : [branch, ...(await git.branchesOf(root, branch))];
    const found = await Promise.all(
      readOutcomes(health.repository, items, "fresh").values(),
    );
    return found
      .flat()
      .filter((p) => p.state === "OPEN")
      .map((p) => ({ ...p, branch }));
  };
  const pulls = await Promise.all(
    repairsSince(health, work).map(readPulls),
  ).catch(() => {
    throw new Refusal(
      502,
      "Ducky could not check if another agent already repairs it. Nothing was started. Try again.",
    );
  });
  const now = repairOf(health, {
    ...{ ...work, prs: pulls.flat() },
    workflows: { runs: workflows.runs() },
  });
  if (!now) return;
  return now.state === "open"
    ? `#${now.pull!.number} already repairs it. Merge or close it first.`
    : "An agent already repairs it.";
}
