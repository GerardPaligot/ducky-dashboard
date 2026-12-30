// The files that the open work of a project changes, for the Gardener and for the owner. It
// refuses nothing. `overlaps.ts` compares two tasks with each other.
import { assignedTaskIds } from "../shared/links.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type OpenWork } from "../shared/schema/garden.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { writersIn } from "./overlaps.ts";
import { type Services } from "./services.ts";
import { inBatches } from "./sources/cache.ts";

const mostPulls = 20;

type Work = OpenWork["work"][number];

// Whether nothing of its work can still be merged, from what the snapshot has.
const isOver = (agent: Agent, data: Snapshot) =>
  agent.progress?.kind === "finished" &&
  (!!agent.progress.marked ||
    assignedTaskIds(agent, data).every(
      (id) => data.tasks.find((t) => t.id === id)?.completed,
    ));

// The agents that write what the owner accepted, or repair the default branch. They have no
// task. One that the owner took back is not open any more.
function othersIn(project: LinkedProject, data: Snapshot) {
  const dropped = new Set(
    data.workflows?.runs.flatMap((r) => (r.dismissed ? [r.id] : [])),
  );
  const own = new Set(
    (data.assignments ?? []).flatMap((a) =>
      a.projectId === project.id &&
      (a.lessons || a.repair) &&
      !dropped.has(a.requestId)
        ? [a.agentId]
        : [],
    ),
  );
  return data.agents.filter((a) => a.checkout && own.has(a.id));
}

// It gives numbers, branches and files, and never a title. What cannot be read counts in
// `unread`.
export async function readOpenWork(
  { git, readChangedFiles, readOpenPRs }: Services,
  project: LinkedProject,
  data: Snapshot,
): Promise<OpenWork> {
  const { repository } = project;
  const work: Work[] = [];
  let unread = 0;
  const add = (found: Work) => {
    if (found.files.length) work.push(found);
  };
  const open = await readOpenPRs(repository).catch(() => {
    unread++;
    return [];
  });
  const latest = open.toSorted((a, b) => b.number - a.number);
  unread += Math.max(0, latest.length - mostPulls);
  const branches = new Set(open.map((p) => p.branch));
  const checkouts = new Map(
    [...writersIn(project, data), ...othersIn(project, data)]
      .filter(
        (a) =>
          !a.branchPRs?.length &&
          !(a.branch && branches.has(a.branch)) &&
          !isOver(a, data),
      )
      .map((a) => [a.checkout!, a.branch ?? ""]),
  );
  await inBatches(latest.slice(0, mostPulls), async ({ branch, number }) => {
    try {
      const files = await readChangedFiles(repository, number);
      add({
        ...{ pull: number, branch },
        files: files.flatMap((f) =>
          f.previous ? [f.path, f.previous] : [f.path],
        ),
      });
    } catch {
      unread++;
    }
  });
  await inBatches([...checkouts], async ([cwd, branch]) => {
    try {
      const base = await git.defaultBranch(cwd);
      if (!base) throw Error("No default branch");
      const start = await git.mergeBase(cwd, base);
      const files = await Promise.all([
        git.changedSince(cwd, start),
        git.untracked(cwd),
      ]);
      add({ branch, files: files.flat() });
    } catch {
      unread++;
    }
  });
  return { work, unread };
}
