import { GitMerge } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import {
  fixOf,
  projectFor,
  projectProblem,
  pullLabel,
  type Entry,
} from "../../shared/state/work.ts";
import { canFixFeedback, worktreeReasons } from "../../shared/launch.ts";
import { repositoryOf } from "../../shared/links.ts";
import { solvesConflicts } from "../../shared/workflows-conflicts.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { Status, Reason } from "./ui.tsx";

// Names each pull request that has conflicts, and offers to fix them.
export function Conflicts({
  prs,
  data,
  project,
  from,
}: {
  prs: PR[];
  data: Snapshot;
  // The project on screen, if there is one.
  project?: DuckyProject;
  // The task that lists these pull requests.
  from?: Entry;
}) {
  const { data: overview, show } = useDucky();
  return prs
    .filter((pr) => pr.conflicts)
    .map((pr) => {
      const repository = repositoryOf(pr.url);
      const source = { kind: "PR" as const, value: pr };
      const home = project ?? projectFor(source, data);
      const state = fixOf(pr, data)?.state;
      const handled = solvesConflicts(pr, overview);
      const problem = projectProblem(home, overview);
      const refusal =
        !canFixFeedback(pr) || !pr.baseRefName
          ? worktreeReasons.branch
          : home?.repository.toLowerCase() !== repository &&
            "To fix them, link its repository as a project or open it from its project.";
      return (
        <div className="conflicts" key={pr.url}>
          <p>
            {pullLabel(pr.number, repository, data)} conflicts with{" "}
            <code>{pr.baseRefName ?? "its base branch"}</code>
          </p>
          {state === "fixing" ? (
            <Status tone="running">Fixing conflicts</Status>
          ) : (
            <>
              {handled && (
                <p className="muted">
                  The workflow of its task solves them. You can still do it
                  yourself.
                </p>
              )}
              {state === "remain" && !handled && (
                <p className="waiting">
                  The last fix ended and the conflicts remain. Check the answer
                  of its agent.
                </p>
              )}
              {refusal ? (
                <p className="muted">{refusal}</p>
              ) : (
                <>
                  <button
                    className="secondary"
                    disabled={!!problem}
                    onClick={() =>
                      show({
                        kind: "launch",
                        profile: "conflict-fixer",
                        source,
                        from,
                      })
                    }
                  >
                    <GitMerge />
                    Fix conflicts
                  </button>
                  <Reason projectId={home?.id}>{problem}</Reason>
                </>
              )}
            </>
          )}
        </div>
      );
    });
}
