// Where an agent works on a pull request.
export const worktreeName = (shared: boolean, inDucky = false) =>
  !shared
    ? "New worktree"
    : inDucky
      ? "Worktree of this task"
      : "Worktree of this pull request";

// Why it does not work in the one of the pull request.
export const NotShared = ({
  reason,
  inDucky,
}: {
  reason: string;
  // Whether its bots review in Ducky, also before the pull request.
  inDucky?: boolean;
}) => (
  <small>
    The worktree of this {inDucky ? "task" : "pull request"} is not available.{" "}
    <span>{reason}</span>
  </small>
);
