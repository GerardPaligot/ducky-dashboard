import { healthOf } from "../../../shared/health.ts";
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
import { endOpened, openPull } from "../opened.ts";
import { Refusal, type Call, type Route } from "../route.ts";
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

export const finishRepair = (launch: ApprovedLaunch) =>
  openPull(launch, {
    number: 63,
    title: "Read the amounts with and without spaces",
    headRefOid: commitId("ab63"),
  });

// The merge of a repair starts the checks of the branch.
export function afterRepair(pr: PR) {
  if (endOpened(pr)?.repair) runChecks(repositoryOf(pr.url)!, pr.headRefOid);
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
