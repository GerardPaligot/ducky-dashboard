import { useDucky } from "../lib/ducky.ts";
import { useFilter } from "../components/useFilter.tsx";
import { useProjectWorktrees } from "../lib/worktrees.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { StackedPulls } from "./PullRequests.tsx";
import { WorktreeBoard } from "./Worktrees.tsx";

// The pull requests of a project, then its worktrees, which Ducky checks only here.
export function ProjectCode({
  project,
  data,
}: {
  project: LinkedProject;
  data: Snapshot;
}) {
  const { open } = useDucky();
  const filter = useFilter();
  const check = useProjectWorktrees(project);
  return (
    <>
      <section aria-label="Pull requests">
        <h2>
          Pull requests
          <code>{data.prs.length}</code>
        </h2>
        <p className="muted">
          {project.tasks.tracker === "github"
            ? "The 50 latest open PRs of the repository"
            : "Linked PRs among the 50 latest open repository PRs"}
        </p>
        <div className="panel">
          <StackedPulls data={data} list={data.prs} open={open} />
        </div>
      </section>
      <section aria-label="Worktrees">
        <div className="heading">
          <h2>Worktrees</h2>
          {filter.input}
        </div>
        <WorktreeBoard
          check={check}
          matches={filter.matches}
          project={project}
        />
      </section>
    </>
  );
}
