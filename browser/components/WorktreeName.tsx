// Where an agent works on a pull request.
export const worktreeName = (shared: boolean) =>
  shared ? "Worktree of this pull request" : "New worktree";

// Why it does not work in the one of the pull request.
export const NotShared = ({ reason }: { reason: string }) => (
  <small>
    The worktree of this pull request is not available. <span>{reason}</span>
  </small>
);
