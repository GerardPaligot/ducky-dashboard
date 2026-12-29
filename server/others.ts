import { pullsProblem } from "../shared/links.ts";
import { type Work } from "../shared/occupied.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { codeOf, tasksIn } from "../services/index.ts";
import { type Agents } from "./agents.ts";
import { connect } from "./connections.ts";
import { unanswered } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";

export type Seen = Pick<Work, "agents" | "prs" | "tasks"> & {
  // The agents without what only GitHub and the tasks link to them.
  rows: Agent[];
};

const unchecked = (name: string) => ({
  unread: `Ducky cannot check ${name}.`,
});

// Who works where, for `occupiedBy`. When something does not answer, it says what,
// because nobody may then be taken for absent.
export async function readOthers(
  services: Pick<Services, "limits" | "readProjectSources">,
  linked: ReturnType<Agents["linkedAgents"]>,
  catalog: Catalog,
  { tasks: source, repository }: DuckyProject,
  taskIds: string[],
  // The one that must be in the answer. Without it, any task will do.
  needed?: string,
): Promise<Seen | { unread: string }> {
  const found = await linked.catch(() => undefined);
  if (!found) return unchecked("Git");
  const { rows, refs, started } = found;
  if (!taskIds.length) return { rows, agents: rows, prs: [], tasks: [] };
  const data = await services
    .readProjectSources(source, repository, taskIds, {
      prNumbers: rows.flatMap((a) => a.prNumber ?? []),
      branches: rows.flatMap((a) => a.branch ?? []),
    })
    .catch(() => undefined);
  if (!data) return unchecked(tasksIn(source).name);
  const { errors, prs, tasks } = data;
  // An agent can be linked to the task only by its pull request.
  if (pullsProblem(errors, repository))
    return { unread: unanswered(services, codeOf(repository)) };
  // A long list always has an error, but it holds the tasks that Ducky asks for by ID.
  const unread = errors[tasksIn(source).errors];
  const listed = needed ? tasks.some((t) => t.id === needed) : tasks.length;
  if (unread && !listed) return { unread };
  const sources = catalog.sources.map((s) => s.project);
  return {
    ...{ rows, prs, tasks },
    agents: connect(
      { ...data, issues: [], agents: rows, sources },
      refs,
      started,
    ),
  };
}
