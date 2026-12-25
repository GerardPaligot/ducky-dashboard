import { GitMerge } from "lucide-react";
import { type Overlay } from "../lib/navigation.ts";
import { fixOf, projectFor, pullLabel, type Entry } from "../lib/work.ts";
import { canFixFeedback, worktreeReasons } from "../../shared/launch.ts";
import { repositoryOf } from "../../shared/links.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { Status } from "./ui.tsx";

// Names each pull request that has conflicts, and offers to fix them.
export function Conflicts({
  prs,
  data,
  project,
  from,
  show,
}: {
  prs: PR[];
  data: Snapshot;
  // The project on screen, if there is one.
  project?: DuckyProject;
  // The task that lists these pull requests.
  from?: Entry;
  show: (o: Overlay) => void;
}) {
  return prs
    .filter((pr) => pr.conflicts)
    .map((pr) => {
      const repository = repositoryOf(pr.url);
      const source = { kind: "PR" as const, value: pr };
      const home = project ?? projectFor(source, data);
      const state = fixOf(pr, data)?.state;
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
              {state === "remain" && (
                <p className="waiting">
                  The last fix ended and the conflicts remain. Check the answer
                  of its agent.
                </p>
              )}
              {refusal ? (
                <p className="muted">{refusal}</p>
              ) : (
                <button
                  className="secondary"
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
              )}
            </>
          )}
        </div>
      );
    });
}
