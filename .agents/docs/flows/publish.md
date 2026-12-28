# A request to send work

1. `server/publish.ts` finds the worktrees with work that GitHub does not have, and the one agent of each that can send it. It reads Git first and asks GitHub only when something is left. Only the overview does this, because a project does not know every agent of a worktree.
2. The page shows the message of `shared/publish.ts`. `POST /api/publish` reads everything again without the cache, rebuilds the message and refuses a mismatch.
3. The request is reserved, sent and confirmed like a [launch](launch.md), in the same turn of the worktree. Only this route and the answer to a [blocked agent](unblock.md) send to a checkout with changes. That agent can have work that is not committed, and Ducky sends only if it did nothing since.
4. The message that asks for a commit before a [review in Ducky](reviews.md) goes the same way, and pushes nothing. After that review, the worktree belongs to its author, also when another bot fixed the findings there. The reviewers only read the commit, so they do not block the button while the worktree is clean at that commit. `crowded` says that only another agent at work keeps this one from getting a message.
5. The request is over when GitHub has the work. Until then, `publicationState` says if it was sent, is not confirmed, or left work that is not pushed.
