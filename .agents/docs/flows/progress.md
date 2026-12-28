# The label of an agent

1. `decide` in `shared/progress.ts` holds the order of the labels. The server calls it once for each agent of the overview, and every page shows the result. The page copies it to the agents of a project, because only the overview knows every agent of a worktree.
2. `server/progress.ts` reads the facts at the same time as the other sources. It reads the files of a worktree after new activity, or once a minute. Only the agent that worked last there, and that may write, can have work that is not pushed.
3. `server/sources/outcomes.ts` asks GitHub for the pull requests of each branch and number, whatever their state. It asks again at each refresh, and every five minutes when all are merged, because a closed one can open again. A quiet project or [few points of GitHub](github.md#what-waits) make it wait longer.
4. A merge can remove what linked an agent to its pull request, such as its worktree. So `server/storage/progress.ts` keeps each link that was seen while the pull request was open. One that is still open keeps its label. A merge that is older than the last activity of the agent does not count.
5. A check that fails gives a note, and never **Finished**.
6. A mark of the owner is stored with the date of the agent. Opening a conversation can change that date, so only a run, a new question or a new unread result ends the mark.
