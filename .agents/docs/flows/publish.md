# A request to send work

1. `server/publish.ts` finds the worktrees with work that GitHub does not have, and the one agent of each that can send it. It reads Git first and asks GitHub only when something is left. Only the overview does this, because a project does not know every agent of a worktree.
2. The page shows the message of `shared/publish.ts`. `POST /api/publish` reads everything again without the cache, rebuilds the message and refuses a mismatch.
3. The request is reserved, sent and confirmed like a [launch](launch.md), in the same turn of the worktree. Only this route and the answer to a [blocked agent](unblock.md) send to a checkout with changes. That agent can have work that is not committed, and Ducky sends only if it did nothing since.
4. The message that asks for a commit before a [review in Ducky](reviews.md) goes the same way, and pushes nothing. After that review, the worktree belongs to its author, also when another bot fixed the findings there. The reviewers only read the commit, so they do not block the button while the worktree is clean at that commit. `crowded` says that only another agent at work keeps this one from getting a message.
5. Work that is already on GitHub still needs its pull request. So a workflow gives `from` to `readWork`, and `pushedWork` in `server/pushed.ts` says what follows, from Git and a fresh answer of GitHub. The page gives no `from`, because that would ask GitHub about every pushed worktree at each refresh.

   | The branch on GitHub                                                       | What follows                                                 |
   | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
   | Has nothing that the default branch, or the start of an early task, misses | `nothingToSend`, so the agent is [blocked](unblock.md)       |
   | Has an open pull request                                                   | Nothing is sent, and the next check uses that one            |
   | Has only pull requests that ended                                          | Nothing is sent, and the next check stops or ends the task   |
   | Has no pull request                                                        | The agent gets the message, also when it has nothing to push |
   | Git or GitHub did not answer                                               | Nothing is sent, and Ducky tries again                       |

6. The request is over when GitHub has the work. Until then, `publicationState` says if it was sent, is not confirmed, or left work that is not pushed.

## The name of the branch

The bot that opens a pull request can choose the name of its branch on the code service. `nameRule` in `shared/branches.ts` tells it how. The branch on this Mac never changes.

1. A prompt with this rule has a blank for a key. `giveNameKey` in `server/branches.ts` fills it at each start and keeps only the hash. The last key of a launch is the only one that counts. It ends when the work is merged, closed or stopped. **Open PR** can still give a new one after that.
2. Without a rule in the project, the bot asks nothing and pushes with the usual name. No name is stored. The one exception is a bot that already pushed under another name: it sends that name, and point 5 follows.
3. With a rule, or after such a push, it sends a name to `POST /api/branch`. `receiveName` handles one request at a time for each repository. `whyNotName` says why a name is refused. The first refusal is a 409, and the second one leaves the usual name with its reason. A refused name is never stored.
4. For an accepted name, Git first follows it with `git.follow`, then the table `branchNames` keeps it, then the bot gets the answer. So a `git push` without a name goes there, and a name is always known before its first push. When a name is taken back, `git.unfollow` comes before the save.
5. A bot can have pushed under another name before it asks. `findPushed` then keeps that branch: it has the name that the bot sends, or the same last commit as the local branch. All its commits are in the local branch, and one of them is work of this task. A branch of another task never counts, and neither does a name that `whyNever` refuses: one of a long-lived branch, one that begins like those of Ducky, or one that is not plain enough for a command. This comes before `whyNotName`, which refuses a name that exists.
6. The first push has `--force-with-lease` with an empty value. Git then refuses it if the branch exists. A usual push could move the branch of somebody else forward. This is no force push over existing work. The only one is `pushOver`, for a pull request [on top of another one](reviews.md#a-pull-request-on-top-of-the-one-below).
7. The same request sent again gets the same name, also when a robot pushed on top of the work there. If somebody else made that branch meanwhile, the bot has to choose another one.
8. A question that failed is a 502. It counts no refusal and saves nothing.
9. A task that [started early](roadmaps.md#a-start-from-code-that-is-not-merged-yet) gets no name before the merges that it waits for, or before `early.stack` says on which pull request it opens.
10. With `early.stack`, `fillStack` changes the approved prompt just before it is sent: the pull request opens against the branch below, and its description says `Merge #N first.` The sentences against a push to the default branch keep its real name.

`withNames` translates each read of the service. It proves a pull request by its number, or by its head in the local branch. A head from elsewhere also counts while the branch of origin is at it, if it is on top of a commit of the local branch that the default branch does not have. If the service or Git does not answer, the read fails, and nobody says that there is no pull request. Only the list of the page goes on without this proof.

When a copy of the database is restored, `takeBranches` replaces its names and keys with those of the database that it replaces, for the linked projects. A name of the copy can have been taken back since, and a name that was pushed since has no other proof.
