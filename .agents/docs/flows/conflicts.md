# A fix of conflicts

1. `/api/projects/:id/author` finds the agent that wrote the pull request, or says why it cannot be reused. It only fills the form. The launch checks everything again.
2. The fix is a [launch](launch.md) with the use `conflict-fixer`. `shared/conflicts.ts` works out its state from the launches, the agents and the pull request, for the page and for the refusal of a second fix. It counts the launches of every project, also those that a tool that is down hides.
3. A fix also has a turn for its pull request, because two projects can share a repository. The server reads the pull request again just before the start.
4. When GitHub shows no conflict after it, the overview saves `done` in the launch, so a later conflict is a new one. An answer of GitHub can be a minute old, so Ducky waits two minutes before it says that conflicts remain, unless GitHub already shows the new commit of the agent and says if it has conflicts (`server/shown-work.ts`). It then saves `ended`, so later work of the same agent does not look like the fix.

A pull request [on top of another one](reviews.md#a-pull-request-on-top-of-the-one-below) can have a conflict with a new commit below. The message of the step `update` solves it in the worktree, without a push. Ducky then pushes the result itself. No prompt allows a force push.
