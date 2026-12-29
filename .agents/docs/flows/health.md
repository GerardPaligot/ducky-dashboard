# The health of the default branch

A merge can break the default branch, or its checks never start. The owner hears of it at once and starts the repair in one click. Ducky merges nothing by itself meanwhile.

1. `services/github/health.ts` asks GitHub about each repository of a linked project. The first question is about the latest commit of the default branch only, because the list of commits is slow. A branch that passed needs no other one. Otherwise `readHealth` reads the last commits with their pull requests, then the checks of the older ones, a few at a time, down to the last one that passed on this branch. It keeps those that ended, so that a branch that stays red does not cost them again. `mainline` follows the first parent only, because the CI of a merged branch says nothing about the default branch.
2. `outcomeOf` says what one check became, and `judge` what a commit is. A failed check is enough for **broken**. A job of GitHub Actions that failed without a step never started, so the commit is **not tested**, with the reason of GitHub. The same applies to checks that stay in the queue, that were cancelled on the latest commit, or that never appear in a branch that has a CI. A commit where CI skipped every check decides nothing: the one before it does. `startsWithin` gives them ten minutes. The checks of a pull request do not count.
3. `toHealth` gives the state of the latest commit. `since` is the first bad commit after the last one that passed, and `mine` says if the owner merged it. Without one that passed in the list of GitHub, `orEarlier` says that an older commit can be the first. `services/github/main.ts` asks here too when the latest commit of Ducky failed, so that **Updates** does not call it failed when nobody tested it. A check that is not in the answer can have failed, so an incomplete answer is an error and never a guess.
4. An answer is kept for two minutes, and `settleMerge` forgets it. Without a new one, the page gets the last one with `late`, and [asks less often](github.md) for a branch that passed. A first failure sets `errors.health`, and the page of the project shows it. What decides something never passes `late`: a merge gets an answer that is two minutes old at most, and a repair or a new run of the checks asks GitHub again with `"fresh"`.
5. `shared/health.ts` has the rules that the page and the server share: `redOf` for what needs the owner, `holdsMerges` for the merges, and `repairOf` for the repair that goes on.
6. `followHealth` in `server/activity.ts` tells the owner once, from the first bad commit until the branch passed. It tells nothing about the merge of someone else, or about a branch that was already bad when Ducky first looked. **Passed again** comes only after a notification. The devices get them with those about pull requests.

## The repair

1. A repair is a normal [launch](launch.md) with `repair`, the broken commit, in the place of a task. It always starts a new agent in a new worktree, with a use of `repairUses`, and it cannot be planned.
2. The prompt has the names of the failed checks and the commits, but no title and no log. The agent reads those on GitHub, where it knows that they are data. The prompt allows one push and one pull request.
3. `readBroken` in `server/repairs.ts` reads the branch again and refuses the start unless it is still broken at this commit.
4. `whyRepaired` refuses a second repair while an agent or a workflow is on the first one, or while its pull request is open. Only GitHub can say that this one is closed, so without an answer nothing starts. `alone` makes two clicks wait for each other.
5. The [workflow](workflows.md) of the project follows, as after a task. Its pull request is the only one that Ducky merges while the branch is broken.

## The checks again

`POST /api/health/rerun` is for a branch that was not tested. `rerunChecks` starts the runs of the latest commit again, only while the page and GitHub agree on this commit. With [the merge](merge.md), it is one of the [writes of Ducky to GitHub](../architecture.md). `asked` remembers it for ten minutes, because GitHub shows it late: a second click does nothing, and the page shows the checks as running. When GitHub refuses some of the runs, the owner hears it, and the next click starts only those. It is in memory only. After a restart, only what GitHub shows prevents a second start.
