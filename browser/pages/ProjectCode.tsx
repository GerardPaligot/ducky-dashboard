import { hasCode, hasEveryPull } from "../../shared/tasks.ts";
import { useEffect, useRef } from "react";
import { useDucky } from "../lib/ducky.ts";
import { useFilter } from "../components/useFilter.tsx";
import { worktreeHash } from "../lib/navigation.ts";
import { useProjectWorktrees } from "../lib/worktrees.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { StackedPulls } from "./PullRequests.tsx";
import { WorktreeBoard } from "./Worktrees.tsx";

// The pull requests of a project, if it has a code service, then its worktrees, which
// Ducky checks only here.
export function ProjectCode({
  project,
  data,
}: {
  project: LinkedProject;
  data: Snapshot;
}) {
  const { open, worktreePlace } = useDucky();
  const filter = useFilter();
  const check = useProjectWorktrees(project);
  const { taskId, pull } = worktreePlace;
  const place = worktreeHash({ ...worktreePlace, projectId: project.id });
  useEffect(() => filter.setQuery(""), [place]);
  // The pull requests can fill the screen. Without the list, the page is too short.
  const worktrees = useRef<HTMLElement>(null);
  useEffect(() => {
    if (taskId || pull) worktrees.current?.scrollIntoView();
  }, [place, !check.data]);
  return (
    <>
      {hasCode(project) && (
        <section aria-label="Pull requests">
          <h2>
            Pull requests
            <code>{data.prs.length}</code>
          </h2>
          <p className="muted">
            {hasEveryPull(project)
              ? "The 50 latest open PRs of the repository"
              : "Linked PRs among the 50 latest open repository PRs"}
          </p>
          <div className="panel">
            <StackedPulls data={data} list={data.prs} open={open} />
          </div>
        </section>
      )}
      <section aria-label="Worktrees" ref={worktrees}>
        <div className="heading">
          <h2>Worktrees</h2>
          {filter.input}
        </div>
        <WorktreeBoard
          key={place}
          check={check}
          matches={filter.matches}
          project={project}
          {...worktreePlace}
        />
      </section>
    </>
  );
}
