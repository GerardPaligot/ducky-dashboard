import { prReasons } from "./attention.ts";
import { linksTask } from "./links.ts";
import { type Held } from "./schema/held.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { isOpenSplit } from "./splits.ts";
import { below } from "./stacks.ts";

// What the overview keeps of the page of a project. It leaves out the pull requests and the
// tasks of other people that can never need the owner.
export function heldBy(
  projectId: string,
  { agents, prs, tasks }: Pick<Snapshot, "agents" | "prs" | "tasks">,
  overview: Pick<
    Snapshot,
    | "completions"
    | "designs"
    | "outside"
    | "prs"
    | "splits"
    | "taskEnds"
    | "tasks"
    | "workflows"
  >,
): Held {
  const isWanted = (pr: PR) =>
    prReasons(pr, below(pr, prs)).length > 0 ||
    // The one to merge first changes what is said about the next one.
    prs.some((p) => below(p, prs) === pr);
  const isKnown = (pr: PR) => overview.prs.some((p) => p.url === pr.url);
  const missing = prs.filter((p) => !isKnown(p) && isWanted(p));
  const known = prs.filter((p) => isKnown(p) || missing.includes(p));
  const named = new Set([
    ...(overview.workflows?.runs ?? []).map((run) => run.taskId),
    ...(overview.designs ?? []).map((design) => design.taskId),
    ...(overview.completions ?? []).map((ended) => ended.taskId),
    ...(overview.splits ?? []).filter(isOpenSplit).map((s) => s.taskId),
    ...(overview.taskEnds ?? []).map((end) => end.taskId),
    ...(overview.outside?.asked ?? []).map((asked) => asked.taskId),
  ]);
  const about = tasks.filter(
    (task) => named.has(task.id) || known.some((pr) => linksTask(pr, task)),
  );
  return {
    projectId,
    agents: agents.map((a) => a.id),
    prs: known.map((p) => p.url),
    tasks: about.map(({ id, linkedOnly }) => ({
      id,
      ...(linkedOnly && { linkedOnly }),
    })),
    others: {
      prs: missing,
      tasks: about.filter((t) => !overview.tasks.some((x) => x.id === t.id)),
    },
  };
}
