import { sep } from "node:path";
import {
  canFixFeedback,
  occupied,
  unknownWorktree,
  worktreeReasons,
} from "../shared/launch.ts";
import {
  type Assignment,
  type OrchestratorId,
  type PR,
} from "../shared/schema.ts";
import { toolNames } from "./messages.ts";
import {
  cleanCheckout,
  worktrees,
  type Catalog,
} from "./orchestrators/index.ts";

// Finds the worktree on the branch of a pull request that a new agent can share.
export async function findWorktree(
  catalog: Catalog,
  sourceId: string,
  pr: PR,
  tool: OrchestratorId,
  assignments: Assignment[],
): Promise<
  { id: string; handle: string; agents: string[] } | { reason: string }
> {
  if (!canFixFeedback(pr)) return { reason: worktreeReasons.branch };
  const all = await worktrees(sourceId).catch(() => null);
  if (!all) return { reason: worktreeReasons.unreadable };
  const found = [...all].find(([, { branch }]) => branch === pr.branch);
  if (!found) return { reason: worktreeReasons.none };
  const [id, { head, main }] = found;
  if (main || id === sourceId) return { reason: worktreeReasons.main };
  if (catalog.errors.length)
    return { reason: `Ducky could not check ${toolNames(catalog.errors)}.` };
  if (
    occupied({ agents: catalog.agents, assignments }, id) ||
    catalog.working.some((path) => path === id || path.startsWith(id + sep))
  )
    return { reason: worktreeReasons.occupied };
  const handle = catalog.workspaces.get(id)?.handles[tool];
  if (!handle) return { reason: unknownWorktree(tool) };
  if (head !== pr.headRefOid) return { reason: worktreeReasons.behind };
  if (!(await cleanCheckout(id))) return { reason: worktreeReasons.dirty };
  const agents = catalog.agents.filter((a) => a.workspace.id === id);
  return { id, handle, agents: agents.map((a) => a.id) };
}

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
