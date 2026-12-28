import { approvedAs } from "../shared/architecture.ts";
import { isLaunchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { decisionOn } from "./decisions.ts";
import { type Git } from "./git.ts";
import { type Stores } from "./storage/index.ts";

// How a reviewer reads the design that the owner approved last for a pull request. Its
// file can have changed or be gone, and no agent may read the database of Ducky.
export function giveDesign(
  git: Git,
  {
    designs,
    projects,
  }: Pick<Stores, "projects"> & {
    designs: Pick<Stores["designs"], "all">;
  },
  { repository, sourceId }: DuckyProject,
  { branch, isCrossRepository }: Pick<PR, "branch" | "isCrossRepository">,
): { how: string; approved?: Assignment["approved"] } {
  const here = new Set(
    projects
      .list()
      .filter((p) => p.repository === repository)
      .map((p) => p.id),
  );
  const design =
    // Anyone can give the branch of a fork the same name.
    isCrossRepository === false
      ? designs
          .all()
          .find(
            (d) =>
              here.has(d.projectId) &&
              isLaunchBranch(d.build.requestId, branch),
          )
      : undefined;
  const end = design && decisionOn(design, projects);
  if (end?.kind !== "approved") return { how: approvedAs.none };
  try {
    return {
      // Every worktree of the project can read it. No push sends it, and Git removes it
      // after some weeks.
      how: approvedAs.object(git.keepText(sourceId, end.text)),
      approved: { design: design!.id },
    };
  } catch {
    return {
      how: approvedAs.unread,
      approved: { design: design!.id, unread: true },
    };
  }
}
