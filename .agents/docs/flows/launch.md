# A launch

`fill` in `browser/lib/configurations.ts` chooses what the form opens with. The saved configurations come with the snapshot, but only opening the form, another profile or a removal fills it. A refresh never changes a field.

1. The page builds the prompt with `shared/launch.ts` and shows it.
2. `server/launch.ts` rebuilds it and refuses a mismatch. `server/runs.ts` starts the runs of the global **New run** form.
3. The request ID is reserved in SQLite, then the adapter creates a worktree and starts the agent. `server/orchestrators/orca.ts` first selects the account. It runs one launch at a time for each provider, because Orca has one active account. A `NotStarted` error releases the ID, since nothing reached an agent.
   - A new agent on a pull request can share the worktree that has its branch. `server/worktrees.ts` finds it for the form, and checks it again before the start.
   - `alone` runs one start at a time in each shared checkout, for a new agent and for a reused one. The tools list a new agent late, so `occupied` in `shared/launch.ts` also counts recent launches.
   - The branch of a shared Orca worktree has the launch ID of another agent. If a launch there is not confirmed, Ducky links it to the only agent that appeared in the worktree within five minutes.
4. The launch is confirmed. Without an answer it stays `uncertain` and is never repeated.
