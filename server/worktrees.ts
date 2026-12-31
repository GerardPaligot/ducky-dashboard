import { sep } from "node:path";
import {
  canFixFeedback,
  isLaunchBranch,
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
  refOf,
  countHere,
} from "./orchestrators/index.ts";

export const isInside = (path: string, id: string) =>
  path === id || path.startsWith(id + sep);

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
      ({ path, agentId }) => counts(agentId) && isInside(path, id),
    )
  );
}

type Shared = { id: string; handle: string; agents: string[] };

// Finds the worktree that a new agent can share, by its branch.
async function findShared(
  git: Git,
  catalog: Catalog,
  root: string,
  fits: (branch: string, id: string) => boolean,
  tool: OrchestratorId,
  assignments: Assignment[],
  publications: Publication[],
  // Why its commit is not the one to start from.
  misfit: (id: string, head: string) => Promise<string | undefined>,
  mates?: Set<string>,
  // Who only looks at the work can be there with others, and see what is not committed.
  looks?: true,
): Promise<Shared | { reason: string }> {
  const all = await git.worktrees(root).catch(() => null);
  if (!all) return { reason: worktreeReasons.unreadable };
  const found = [...all].find(([id, tree]) => fits(tree.branch, id));
  if (!found) return { reason: worktreeReasons.none };
  const [id, { head, main }] = found;
  if (main || id === root) return { reason: worktreeReasons.main };
  if (!looks && catalog.errors.length)
    return { reason: uncheckedTools(catalog) };
  if (!looks && busy(catalog, id, assignments, publications, mates))
    return { reason: worktreeReasons.occupied };
  const handle = catalog.workspaces.get(id)?.handles[tool];
  if (!handle) return { reason: unknownWorktree(tool) };
  const reason = await misfit(id, head);
  if (reason) return { reason };
  if (!looks && !(await cleanCheckout(git, id)))
    return { reason: worktreeReasons.dirty };
  const agents = catalog.agents.filter((a) => a.workspace.id === id);
  return { id, handle, agents: agents.map((a) => a.id) };
}

// The one on the branch of a pull request.
export const findWorktree = async (
  git: Git,
  catalog: Catalog,
  root: string,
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
        root,
        (branch) => branch === pr.branch,
        tool,
        assignments,
        publications,
        async (_, head) =>
          head === pr.headRefOid ? undefined : worktreeReasons.behind,
        mates,
      )
    : { reason: worktreeReasons.branch };

// The one of a task that has no pull request yet, at the commit to read or to go on from.
export const findLocal = (
  git: Git,
  catalog: Catalog,
  root: string,
  { branch, commit, place }: { branch: string; commit: string; place?: string },
  tool: OrchestratorId,
  assignments: Assignment[],
  publications: Publication[],
  // The agents that can work there at the same time.
  mates?: Set<string>,
) =>
  findShared(
    git,
    catalog,
    root,
    (name, id) => id === place && name === branch,
    tool,
    assignments,
    publications,
    async (_, head) =>
      head === commit ? undefined : "It is at another commit.",
    mates,
  );

export const hasCommits =
  "It has a commit that the default branch does not have.";

// The one where a designer worked, for the builder that gets its branch. `place` is its
// path, because two branches can fit the same launch.
export const findDesigned = (
  git: Git,
  catalog: Catalog,
  root: string,
  buildId: string,
  place: string | undefined,
  tool: OrchestratorId,
  assignments: Assignment[],
  publications: Publication[],
  // Without a code service, the default branch of this Mac and the one of origin count.
  onThisMac: boolean,
  // Where it started, when that was not the default branch.
  start?: string,
) =>
  findShared(
    git,
    catalog,
    root,
    (branch, id) => id === place && isLaunchBranch(buildId, branch),
    tool,
    assignments,
    publications,
    async (id, head) => {
      if (start) return head === start ? undefined : hasCommits;
      const own = await (
        onThisMac
          ? countHere(git, root, head)
          : defaultBranch(git, root).then((base) =>
              git.beyondRef(id, head, refOf(`${base}`)),
            )
      ).catch(() => null);
      if (own === null) return worktreeReasons.unreadable;
      if (own) return hasCommits;
    },
  );

// The one of the agent that writes the code, for the conversation of its task.
export const findTalk = (
  git: Git,
  catalog: Catalog,
  root: string,
  place: string | undefined,
  tool: OrchestratorId,
) =>
  findShared(
    git,
    catalog,
    root,
    (_, id) => id === place,
    tool,
    [],
    [],
    async () => undefined,
    undefined,
    true,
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
