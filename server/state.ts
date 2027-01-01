// What Ducky saved, for the three answers about what needs the owner and where each task is.
// Only this file knows where it is saved. It starts no refresh and waits for none.
import { historyFor, withPaths } from "../shared/history.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  needsAnswer,
  taskAnswer,
  workAnswer,
  type Saved,
} from "../shared/state/answers.ts";
import { type Kept } from "../shared/state/missing.ts";
import { withKnown } from "../shared/state/known.ts";
import { newestIn } from "../shared/state/page.ts";
import { type Context } from "./context.ts";
import { nameIn } from "./elsewhere.ts";
import { type Last } from "./refresh.ts";
import { showRuns } from "./shown-runs.ts";

export function readState(ducky: Context) {
  const {
    latest,
    local,
    work: overview,
    projects,
    projectView,
    services,
  } = ducky;
  const kept = ({ text, ...last }: Last): Kept => ({
    data: newestIn(withPaths(JSON.parse(text)), latest.pulls, latest.tasks),
    last,
  });

  // The page gets the same from `historyOf`, which can wait for a refresh. This one reads
  // only the workflows of one task.
  async function history(taskId: string, { designs = [] }: Snapshot) {
    const linked = projects.list();
    const ids = new Set(linked.map((p) => p.id));
    const assignments = projects.allAssignments();
    const runs = ducky.workflows
      .runs()
      .filter((run) => run.taskId === taskId && ids.has(run.projectId));
    return historyFor(taskId, {
      runs: await showRuns(ducky, runs, assignments, (id) =>
        nameIn(services, id),
      ),
      // The small form leaves some out. After a restart, there is nothing else before the
      // first refresh.
      designs: overview.peek()?.designs ?? designs,
      assignments,
      projects: linked,
    });
  }

  function saved(): Saved {
    const last = overview.last();
    const found = last && kept(last);
    // The page adds the same to the answer about the tasks at work.
    const read = found && {
      ...found,
      data: withKnown(found.data, ducky.known()),
    };
    return {
      overview: read,
      project(id) {
        const own = projectView(id).last();
        // A project that is not there has no text.
        return own?.text ? kept(own) : undefined;
      },
      history: (taskId) => history(taskId, read!.data),
      reports: (runId) => local.reports(runId),
    };
  }

  return {
    needs: (projectId?: string) => needsAnswer(saved(), projectId),
    work: (projectId?: string) => workAnswer(saved(), projectId),
    task: (id: string, projectId?: string) =>
      taskAnswer(saved(), id, projectId),
  };
}
