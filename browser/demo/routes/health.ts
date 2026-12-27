import { healthOf } from "../../../shared/health.ts";
import { launchBranch } from "../../../shared/launch.ts";
import { repositoryOf } from "../../../shared/links.ts";
import {
  type HealthState,
  type RerunRequest,
} from "../../../shared/schema/health.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { canRerun, repairProblem } from "../../lib/health.ts";
import { ago, commitId } from "../data/basics.ts";
import { link, prs } from "../data/workflows.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withRun } from "../runs.ts";
import { settle } from "../starts.ts";
import { change, read } from "../state.ts";
import { projectOf } from "./projects.ts";

const soon = 4000;

const withState = (
  data: Snapshot,
  repository: string,
  state: HealthState,
  commit?: string,
): Snapshot => ({
  ...data,
  health: data.health!.map((h) =>
    h.repository === repository
      ? { ...h, state, commit: commit ?? h.commit, readAt: ago(0) }
      : h,
  ),
});

// Its checks run, then they pass.
function runChecks(repository: string, commit?: string) {
  change((old) =>
    withState(old, repository, { kind: "running", red: true }, commit),
  );
  setTimeout(
    () => change((old) => withState(old, repository, { kind: "passed" })),
    soon,
  );
}

// What the server refuses.
export function checkRepair({ projectId, repair, requestId }: ApprovedLaunch) {
  const data = read();
  const health = healthOf(projectOf(projectId).repository, data);
  const problem = health
    ? repairProblem({ ...health, commit: repair! }, data, requestId)
    : "This project has no checks.";
  if (problem) throw new Refusal(409, problem + " Nothing was started.");
}

const number = 63;

// The agent of a repair opened its pull request and ended. The workflow goes on.
export const finishRepair = ({ projectId, requestId }: ApprovedLaunch) =>
  change((old) => {
    const { repository } = old.projects!.find((p) => p.id === projectId)!;
    const branch = launchBranch(requestId);
    const updatedAt = ago(0);
    const pr: PR = {
      ...prs[0],
      ...{ number, branch, updatedAt, url: link(number), taskId: undefined },
      title: "Read the amounts with and without spaces",
      headRefOid: commitId("ab63"),
      ...{ conflicts: false, mergeState: "allowed", unresolved: 0 },
    };
    const next: Snapshot = {
      ...old,
      agents: old.agents.map((a) =>
        a.launchId === requestId
          ? {
              ...{ ...a, status: "done", stage: "Done", unread: true },
              ...{ updatedAt, branch, branchPRs: [pr.url] },
              ...{
                prNumber: number,
                prRepository: repository,
                prVia: "branch",
              },
            }
          : a,
      ),
      assignments: old.assignments!.map((a) =>
        a.requestId === requestId ? { ...a, ended: true } : a,
      ),
      prs: [pr, ...old.prs],
    };
    return settle(
      withRun(next, requestId, (run) => ({
        ...run,
        pull: { number, url: pr.url },
        state: run.steps.some((s) => s.review)
          ? { kind: "waiting", step: "review", queue: { since: updatedAt } }
          : { kind: "ready", at: updatedAt, open: 0 },
      })),
    );
  });

// The merge of a repair ends its workflow, and starts the checks of the branch.
export function afterRepair(pr: PR) {
  const repair = read().assignments!.find(
    (a) => a.repair && launchBranch(a.requestId) === pr.branch,
  );
  if (!repair) return;
  change((old) =>
    withRun(old, repair.requestId, (run) => ({
      ...run,
      state: {
        ...{ kind: "stopped", step: "review", at: ago(0), closed: true },
        reason: "The pull request was merged.",
      },
      dismissed: true,
    })),
  );
  runChecks(repositoryOf(pr.url)!, pr.headRefOid);
}

export const health: Route[] = [
  {
    method: "POST",
    path: "/api/health/rerun",
    answer({ value: { commit, projectId } }: Call<RerunRequest>) {
      const { repository } = projectOf(projectId);
      const known = healthOf(repository, read());
      if (!known || !canRerun({ ...known, commit }, read()))
        throw new Refusal(
          409,
          "These checks cannot run again now. Nothing was sent to GitHub.",
        );
      runChecks(repository);
    },
  },
];
