import { sep } from "node:path";
import {
  canFixFeedback,
  occupied,
  unknownWorktree,
  worktreeReasons,
} from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Git } from "./git.ts";
import { uncheckedTools } from "./messages.ts";
import {
  cleanCheckout,
  defaultBranch,
  type Catalog,
} from "./orchestrators/index.ts";

// Whether an agent works in this worktree, or is about to. The mates do not count.
export function busy(
  catalog: Catalog,
  id: string,
  assignments: Assignment[],
  publications: Publication[],
  mates?: Set<string>,
) {
  const counts = (agentId?: string) => !agentId || !mates?.has(agentId);
  return (
    occupied(
      {
        agents: catalog.agents.filter((a) => counts(a.id)),
        // A tool can list a mate late.
        assignments: assignments.filter((a) => counts(a.agentId)),
        publications,
      },
      id,
    ) ||
    catalog.working.some(
      ({ path, agentId }) =>
        counts(agentId) && (path === id || path.startsWith(id + sep)),
    )
  );
}

type Shared = { id: string; handle: string; agents: string[] };

// Finds the worktree on a branch that a new agent can share.
async function findShared(
  git: Git,
  catalog: Catalog,
  sourceId: string,
  branch: string,
  tool: OrchestratorId,
  assignments: Assignment[],
  publications: Publication[],
  // Why its commit is not the one to start from.
  misfit: (id: string, head: string) => Promise<string | undefined>,
  mates?: Set<string>,
): Promise<Shared | { reason: string }> {
  const all = await git.worktrees(sourceId).catch(() => null);
  if (!all) return { reason: worktreeReasons.unreadable };
  const found = [...all].find(([, tree]) => tree.branch === branch);
  if (!found) return { reason: worktreeReasons.none };
  const [id, { head, main }] = found;
  if (main || id === sourceId) return { reason: worktreeReasons.main };
  if (catalog.errors.length) return { reason: uncheckedTools(catalog) };
  if (busy(catalog, id, assignments, publications, mates))
    return { reason: worktreeReasons.occupied };
  const handle = catalog.workspaces.get(id)?.handles[tool];
  if (!handle) return { reason: unknownWorktree(tool) };
  const reason = await misfit(id, head);
  if (reason) return { reason };
  if (!(await cleanCheckout(git, id))) return { reason: worktreeReasons.dirty };
  const agents = catalog.agents.filter((a) => a.workspace.id === id);
  return { id, handle, agents: agents.map((a) => a.id) };
}

// The one on the branch of a pull request.
export const findWorktree = async (
  git: Git,
  catalog: Catalog,
  sourceId: string,
  pr: PR,
  tool: OrchestratorId,
  assignments: Assignment[],
  publications: Publication[],
  // The agents that can work there at the same time.
  mates?: Set<string>,
) =>
  canFixFeedback(pr)
    ? findShared(
        git,
        catalog,
        sourceId,
        pr.branch,
        tool,
        assignments,
        publications,
        async (_, head) =>
          head === pr.headRefOid ? undefined : worktreeReasons.behind,
        mates,
      )
    : { reason: worktreeReasons.branch };

export const hasCommits =
  "It has a commit that the default branch does not have.";

// The one where a designer worked, for the builder that gets its branch.
export const findDesigned = (
  git: Git,
  catalog: Catalog,
  sourceId: string,
  branch: string,
  tool: OrchestratorId,
  assignments: Assignment[],
  publications: Publication[],
) =>
  findShared(
    git,
    catalog,
    sourceId,
    branch,
    tool,
    assignments,
    publications,
    async (id, head) => {
      const own = await defaultBranch(git, sourceId)
        .then((base) => git.beyondRef(id, head, "refs/remotes/" + base))
        .catch(() => null);
      if (own === null) return worktreeReasons.unreadable;
      if (own) return hasCommits;
    },
  );

const queues = new Map<string, Promise<void>>();

// Runs one piece of work at a time in each checkout.
export function alone<T>(path: string, work: () => Promise<T>): Promise<T> {
  const turn = (queues.get(path) ?? Promise.resolve()).then(work);
  const done = turn
    .then(
      () => {},
      () => {},
    )
    .then(() => {
      if (queues.get(path) === done) queues.delete(path);
    });
  queues.set(path, done);
  return turn;
}
