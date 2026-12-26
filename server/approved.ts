import { execFileSync } from "node:child_process";
import { approvedAs } from "../shared/architecture.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { decisionOn } from "./decisions.ts";
import { options } from "./orchestrators/index.ts";
import { type Stores } from "./storage/index.ts";

// Puts a text in the Git store of the project, which all its worktrees read. No branch
// leads to it, so no push sends it, and Git removes it after some weeks.
const keepObject = (cwd: string, text: string) =>
  execFileSync("git", ["hash-object", "-w", "--stdin"], {
    ...{ ...options, cwd, input: text, encoding: "utf8" },
    stdio: ["pipe", "pipe", "ignore"],
  }).trim();

// How a reviewer reads the design that the owner approved last for a pull request. Its
// file can have changed or be gone, and no agent may read the database of Ducky.
export function giveDesign(
  {
    designs,
    projects,
  }: Pick<Stores, "projects"> & {
    designs: Pick<Stores["designs"], "all">;
  },
  { repository, sourceId }: DuckyProject,
  { branch, isCrossRepository }: PR,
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
              launchBranch(d.build.requestId) === branch,
          )
      : undefined;
  const end = design && decisionOn(design, projects);
  if (end?.kind !== "approved") return { how: approvedAs.none };
  try {
    return {
      how: approvedAs.object(keepObject(sourceId, end.text)),
      approved: { design: design!.id },
    };
  } catch {
    return {
      how: approvedAs.unread,
      approved: { design: design!.id, unread: true },
    };
  }
}
