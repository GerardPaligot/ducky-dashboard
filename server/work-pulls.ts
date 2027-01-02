// Every pull request of the work on a task, in any state, for a decision that must not miss a
// text on one of them. The lists only have open ones, and a task can have left its list.
import { launchBranch } from "../shared/launch.ts";
import { longLived, taskPRs } from "../shared/links.ts";
import { computerOf } from "../shared/places.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Context } from "./context.ts";
import { awayFrom } from "./linked.ts";
import { Refusal } from "./refusal.ts";

type Ducky = Pick<
  Context,
  "branches" | "everyTool" | "progress" | "projects" | "services" | "workflows"
>;

// These tasks with the sub tasks of their splits. Each one has its own pull requests and texts.
export function withSubTasks(
  { splits }: { splits: Pick<Context["splits"], "list"> },
  taskIds: string[],
) {
  const all = new Set(taskIds);
  // A set also gives what is added during the loop, so the split of a sub task counts too.
  for (const taskId of all)
    for (const split of splits.list())
      if (split.taskId === taskId)
        for (const part of split.parts) if (part.taskId) all.add(part.taskId);
  return [...all];
}

// Throws when a part of the answer cannot be read. What is not there is no failure.
export async function pullsOfWork(
  { branches, everyTool, progress, projects, services, workflows }: Ducky,
  project: DuckyProject,
  taskId: string,
  // What the page knows now: the open pull requests, and the branch of each agent.
  view: Pick<Snapshot, "agents" | "prs" | "tasks">,
): Promise<string[]> {
  if (!hasCode(project)) return [];
  const urls = [...taskPRs(taskId, view).map((pr) => pr.url)];
  // What a repository has to say about a branch or a number.
  const wanted = new Map<string, Set<string | number>>();
  const want = (
    item: string | number | undefined,
    repository = project.repository,
  ) => {
    // The pull requests from such a branch are of everybody.
    if (!item || (typeof item === "string" && longLived.has(item))) return;
    const key = repository.toLowerCase();
    wanted.set(key, (wanted.get(key) ?? new Set()).add(item));
  };

  const runs = workflows.ofTask(project.id, taskId);
  const ids = new Set(runs.map((run) => run.id));
  for (const { pull } of runs) if (pull) urls.push(pull.url);

  const launches = projects
    .assignments(project.id)
    .filter(
      (a) =>
        a.status !== "failed" &&
        (a.taskId === taskId || ids.has(a.requestId) || ids.has(a.workflow!)),
    );
  for (const launch of launches) {
    const { branchOf, existingAgentId, prNumber, requestId, worktreeId } =
      launch;
    want(prNumber);
    if (existingAgentId || worktreeId) continue;
    const own = branchOf ?? requestId;
    const named = branches.of(own);
    for (const item of [
      ...[launchBranch(own), named?.local, named?.remote],
      ...(named?.pulls ?? []),
    ])
      want(item);
  }

  const agentIds = new Set(
    launches.flatMap((a) => a.agentId ?? a.existingAgentId ?? []),
  );
  const [catalog, linked] = await Promise.all([
    agentIds.size ? everyTool() : undefined,
    services.linkedPulls(taskId),
  ]);
  urls.push(...linked);
  const past = progress.knownPulls();
  for (const id of agentIds) {
    urls.push(...(past.get(id) ?? []));
    const agent = view.agents.find((a) => a.id === id);
    // A tool that is silent can still have this agent.
    if (
      !agent &&
      (catalog!.errors.length > 0 ||
        catalog!.agents.some((a) => a.id === id) ||
        awayFrom(catalog!, computerOf(id)))
    )
      throw new Refusal(502, "Ducky could not read every agent of this work.");
    want(agent?.prNumber, agent?.prRepository);
    want(agent?.branch, agent?.branchRepository);
  }

  const found = await Promise.all(
    [...wanted].flatMap(([repository, items]) => [
      ...services.readOutcomes(repository, [...items], "fresh").values(),
    ]),
  );
  urls.push(...found.flat().map((outcome) => outcome.url));
  return [...new Map(urls.map((url) => [url.toLowerCase(), url])).values()];
}
