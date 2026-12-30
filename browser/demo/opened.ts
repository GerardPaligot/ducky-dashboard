import { launchBranch } from "../../shared/launch.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { pullMerged } from "../../shared/workflows-words.ts";
import { ago } from "./data/basics.ts";
import { prs } from "./data/workflows.ts";
import { withRun } from "./runs.ts";
import { settle } from "./starts.ts";
import { change, read } from "./state.ts";

// The agent of a launch without a task opened its pull request and ended. The workflow
// goes on.
export const openPull = (
  { projectId, requestId }: ApprovedLaunch,
  more: Pick<PR, "number" | "title" | "headRefOid">,
) =>
  change((old) => {
    const updatedAt = ago(0);
    const agent = old.agents.find((a) => a.launchId === requestId);
    if (agent?.stage === "Stopped")
      return withRun(old, requestId, (run) => ({
        ...run,
        state: {
          ...{ kind: "stopped", step: "code", at: updatedAt },
          reason: "The agent was stopped.",
        },
      }));
    const { repository } = old.projects!.find((p) => p.id === projectId)!;
    const branch = launchBranch(requestId);
    const { number } = more;
    const pr: PR = {
      ...prs[0],
      ...{ ...more, branch, remote: undefined, updatedAt, taskId: undefined },
      url: `https://github.com/${repository}/pull/${number}`,
      ...{ conflicts: false, mergeState: "allowed", unresolved: 0 },
    };
    const next: Snapshot = {
      ...old,
      agents: old.agents.map((a) =>
        a === agent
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

// Its merge ends the workflow. Gives the launch that opened it, if it had no task.
export function endOpened(pr: PR) {
  const launch = read().assignments!.find(
    (a) => (a.repair || a.lessons) && launchBranch(a.requestId) === pr.branch,
  );
  if (launch)
    change((old) =>
      withRun(old, launch.requestId, (run) => ({
        ...run,
        state: {
          ...{ kind: "stopped", step: "review", at: ago(0), closed: true },
          reason: pullMerged,
        },
        dismissed: true,
      })),
    );
  return launch;
}
