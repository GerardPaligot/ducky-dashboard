# A cleanup of worktrees

1. The **Worktrees** page asks `/api/worktrees`, apart from the snapshot, because checking many checkouts is slow. `server/cleanup.ts` reads Git, the tools and GitHub, then puts each worktree in one group. A check that fails gives **Unknown**.
2. The page sends one removal per request, with the commit it showed. The server checks that worktree again without a cache, inside `alone`, and refuses if anything changed. GitHub can take seconds to answer, so the server reads the commit and the agents once more after it.
3. The tool that manages the worktree removes it, or Git does. Nothing is ever forced. The result comes from what Git and the disk show after, not from the answer of the tool.
