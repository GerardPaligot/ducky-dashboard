import { hasCode } from "../../shared/tasks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useCommenter } from "./Commenter.tsx";
import { SafetyLink } from "./SafetyLink.tsx";

// In a list of risks: strangers can write what an agent of this project reads. Also when
// nobody could tell who can.
export function PublicRisk({ project }: { project: DuckyProject }) {
  const { comments, poster } = useCommenter(project.id, hasCode(project));
  if (!hasCode(project) || (comments && comments.audience !== "public")) return;
  if (poster.isFetching) return;
  return (
    <li className="waiting">
      {comments
        ? "This repository is public."
        : "Ducky could not check if this repository is public."}{" "}
      People you do not know can write issues and comments that an agent reads.{" "}
      <SafetyLink />
    </li>
  );
}
