import { toolNames, toolOf } from "../../services/index.ts";
import { evaluationOf } from "../../shared/completions.ts";
import { redOf } from "../../shared/health.ts";
import { type Health } from "../../shared/schema/health.ts";
import { Failure } from "./BranchHealth.tsx";
import { beginsWork, evaluatesIdea } from "../../shared/evaluations.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { useDucky } from "../lib/ducky.ts";
import { type ProfileId, profileOf } from "../../shared/schema/profiles.ts";
import { forkRefused } from "../../shared/testing.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Provider } from "../../shared/schema/tools.ts";
import { ActiveAccountNote, mayUseActive } from "./Accounts.tsx";
import { feedback } from "./AgentActions.tsx";
import { QuotaWarnings, type UsedAccount } from "./Quotas.tsx";

// What the agent does about a branch whose checks failed.
export const RepairNotice = ({ broken }: { broken?: Health }) =>
  broken && (
    <div className="failure">
      <Failure red={redOf(broken)!} />
      <p>
        The agent finds the cause first. Then it opens one pull request with the
        smallest fix, or with a revert. It never pushes to{" "}
        <code>{broken.branch}</code>.
      </p>
    </div>
  );

// What the owner must read before the start, so it is never in Details.
export function LaunchNotes({
  profile,
  request,
  agent,
  unchecked,
  problem,
  goOn,
  fork,
  shared,
  accounts,
  later,
}: {
  profile?: ProfileId;
  // What starts in a project, once it is known.
  request?: Omit<LaunchRequest, "workflow">;
  // The agent that exists and gets the work.
  agent?: Agent & { provider: Provider };
  // Reads the references of the task again, after Ducky could not.
  unchecked?: () => void;
  // Why the pull request cannot be used.
  problem?: string;
  // Goes on without this pull request, where that is possible.
  goOn?: () => void;
  // The work does not accept a pull request from a fork.
  fork: boolean;
  // Other agents work in the same worktree.
  shared: boolean;
  // Those that the start uses, as far as Ducky knows them.
  accounts: UsedAccount[];
  // It is planned.
  later: boolean;
}) {
  const { data } = useDucky();
  const evaluated =
    request &&
    beginsWork(request) &&
    data.completions?.some(
      (c) =>
        c.taskId === request.taskId &&
        c.projectId === request.projectId &&
        evaluationOf(c),
    );
  return (
    <>
      {unchecked && (
        <p role="alert">
          Cannot verify task references.{" "}
          <button className="inline-action" onClick={unchecked}>
            Retry
          </button>
        </p>
      )}
      {problem && (
        <p role="alert">
          {problem}{" "}
          {goOn && !(profile && profileOf(profile).requiresPR) && (
            <button className="inline-action" onClick={goOn}>
              Go on without it
            </button>
          )}
        </p>
      )}
      {agent &&
        toolOf(agent.orchestrator).activeAccount &&
        (agent.account ? (
          <ActiveAccountNote
            {...{ orchestrator: agent.orchestrator, provider: agent.provider }}
          />
        ) : (
          <small>
            Ducky does not know the account of this agent.{" "}
            {mayUseActive(agent.orchestrator)}
          </small>
        ))}
      <QuotaWarnings accounts={accounts} later={later} />
      {fork && <p role="alert">{forkRefused}</p>}
      {shared && (
        <p>
          Until this agent finishes, do not message the other agents of this
          worktree in {toolNames("or")}. Ducky cannot prevent it.
        </p>
      )}
      {profile === "review-fixer" && <p>{feedback}</p>}
      {profile === "docs-updater" && (
        <p>
          The agent changes only documentation. It can push to the PR branch
          only if verification passes. If nothing has to change, it says so.
        </p>
      )}
      {evaluatesIdea(profile) && (
        <p>
          It tests if the idea is worth it, for 30 minutes at most and only with
          test data, and changes no code and no task.
        </p>
      )}
      {evaluated && (
        <p>Your teammate gets the answer of the evaluation of this idea.</p>
      )}
      {profile === "challenger" && (
        <p>
          This starts at least two more reviewers, by default one Codex and one
          Claude. It uses more of both subscriptions than Review PR.
        </p>
      )}
    </>
  );
}
