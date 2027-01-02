// Why only a click can end work, whatever the owner confirmed before: a bot can have read a text
// of somebody outside of the project and then called the command.
import { projectHash } from "../../shared/page-address.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type OnPage } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { askWhyPage } from "../merge.ts";
import { startFacts } from "../start-facts.ts";
import { pullsOfWork, withSubTasks } from "../work-pulls.ts";

type Work = { pulls: string[]; taskIds: string[] };

// Every task and every pull request of this work, or the page when one of them has a text from
// outside or cannot be read. `also` has a pull request that is known already.
export async function readWork(
  ducky: Context,
  project: DuckyProject,
  overview: Snapshot,
  { pulls: also = [], taskIds: asked }: Partial<Work> & Pick<Work, "taskIds">,
): Promise<OnPage | Work> {
  const taskIds = withSubTasks(ducky, asked).sort();
  const pulls = await startFacts(ducky)
    .project(project.id, overview)
    .then((view) =>
      Promise.all(
        taskIds.map((taskId) =>
          pullsOfWork(ducky, project, taskId, {
            agents: [...view.agents, ...overview.agents],
            prs: [...view.prs, ...overview.prs],
            tasks: view.tasks,
          }),
        ),
      ),
    )
    .catch(() => undefined);
  if (!pulls) {
    const [taskId] = asked;
    return {
      page: projectHash(project.id, taskId ? { taskId } : { tab: "code" }),
      says: "Ducky could not read every pull request of this work, so only a click on the page can do this.",
    };
  }
  const work = {
    taskIds,
    pulls: [
      ...new Map(
        [...pulls.flat(), ...also].map((url) => [url.toLowerCase(), url]),
      ).values(),
    ].sort(),
  };
  return (
    (await askWhyPage(ducky.services, { projectId: project.id, ...work })) ??
    work
  );
}

export async function whyOnPage(...asked: Parameters<typeof readWork>) {
  const found = await readWork(...asked);
  return "page" in found ? found : undefined;
}
