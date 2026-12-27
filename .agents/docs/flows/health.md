# The health of the default branch

A merge can break the default branch, or its checks never start. The owner hears of it at once and starts the repair in one click. Ducky merges nothing by itself meanwhile.

1. `server/sources/health.ts` asks GitHub two questions for each repository of a linked project. The first one reads the last commits of the default branch and their pull requests. The second one reads the checks, from the latest commit down to the last one that passed, 20 commits at most. `mainline` follows the first parent only, because the CI of a merged branch says nothing about the default branch.
2. `outcomeOf` says what one check became, and `judge` what a commit is. A failed check is enough for **broken**. A job of GitHub Actions that failed without a step never started, so the commit is **not tested**, with the reason of GitHub. The same applies to checks that stay in the queue, that were cancelled on the latest commit, or that never appear in a branch that has a CI. `startsWithin` gives them ten minutes. The checks of a pull request do not count.
3. `toHealth` gives the state of the latest commit. `since` is the first bad commit after the last one that passed, and `mine` says if the owner merged it. A check that is not in the answer can have failed, so an incomplete answer is an error and never a guess.
4. An answer is kept for two minutes, and `settleMerge` forgets it. Without a new one, the page gets the last one with `late`. A first failure shows nothing. What decides something never passes `late`: a merge gets an answer that is two minutes old at most, and a repair or a new run of the checks asks GitHub again with `"fresh"`.
5. `shared/health.ts` has the rules that the page and the server share: `redOf` for what needs the owner, `holdsMerges` for the merges, and `repairOf` for the repair that goes on.
6. `followHealth` in `server/activity.ts` tells the owner once, from the first bad commit until the branch passed. It tells nothing about the merge of someone else, or about a branch that was already bad when Ducky first looked. **Passed again** comes only after a notification. The devices get them with those about pull requests.

## The repair

1. A repair is a normal [launch](launch.md) with `repair`, the broken commit, in the place of a task. It always starts a new agent in a new worktree, with a job of `repairJobs`, and it cannot be planned.
2. The prompt has the names of the failed checks and the commits, but no title and no log. The agent reads those on GitHub, where it knows that they are data. The prompt allows one push and one pull request.
3. `readBroken` in `server/repairs.ts` reads the branch again and refuses the start unless it is still broken at this commit.
4. `whyRepaired` refuses a second repair while an agent or a workflow is on the first one, or while its pull request is open. Only GitHub can say that this one is closed, so without an answer nothing starts. `alone` makes two clicks wait for each other.
5. The [workflow](workflows.md) of the project follows, as after a task. Its pull request is the only one that Ducky merges while the branch is broken.

## The checks again

`POST /api/health/rerun` is for a branch that was not tested. `rerunChecks` starts the runs of the latest commit again, only while the page and GitHub agree on this commit. With [the merge](merge.md), it is one of the two writes of Ducky to GitHub. `asked` remembers it for ten minutes, because GitHub shows it late: a second click does nothing, and the page shows the checks as running. It is in memory only. After a restart, only what GitHub shows prevents a second start.
