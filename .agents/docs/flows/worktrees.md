# A cleanup of worktrees

1. The **Worktrees** page asks `/api/worktrees`, apart from the snapshot, because checking many checkouts is slow. `server/cleanup.ts` reads Git, the tools and GitHub, then puts each worktree in one group. A check that fails gives **Unknown**. `server/owners.ts` finds the tasks and pull requests of each one from its agents, its launches and its branch, and says if they are finished. A finished one does not wait for seven days.
2. The page sends one removal per request, with the commit it showed. The server checks that worktree again without a cache, inside `alone`, and refuses if anything changed. It reads the tasks again too. GitHub can take seconds to answer, so the server reads the commit and the agents once more after it.
3. The tool that manages the worktree removes it, or Git does. Nothing is ever forced. The result comes from what Git and the disk show after, not from the answer of the tool.
4. `server/sizes.ts` measures the safe ones in the background after each list, one at a time. The page asks `/api/worktrees/sizes` while the list to confirm is open.
