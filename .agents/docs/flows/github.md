# The points of GitHub

GitHub gives the account of the owner 5,000 points for each hour. Ducky, the agents and the commands of the owner share them. Ducky first asks fewer questions, then slows down only what nobody waits for.

## Fewer questions

1. `server/sources/pulls.ts` asks for the open pull requests of a repository in one query, `Pulls`, with their checks, threads and reviews. It is one request, whatever the number of pull requests up to 25, and its points depend on the size of the page. A repository with more pull requests than a page has a second query for those of the owner.
2. The same answer has `marks`: the latest change of an issue, and the latest commit of the default branch with its checks. `mark` in `server/sources/index.ts` compares them with the last ones. The issues and the health of the branch are read again only when their mark changed, or after 5 and 10 minutes.
3. Reads of single pull requests in the same moment go in one query, and so do the outcomes.
4. `guard` in `server/sources/problems.ts` gives two callers that ask the same within a second one answer. A write ends this, because what was asked before it is wrong after it.

Every query asks for `rateLimit { cost }` and has a name. A query without a name counts with the name of its command.

## What is left

`server/sources/points.ts` learns the points from the headers of each answer, which `run.ts` gets with `gh api --include`. `gh api rate_limit` is not enough: GitHub counts one account in more than one place, each with its own end, and this command shows only one of them. The lowest count decides.

- **normal**: 1,500 points or more, or not known yet.
- **saving**: fewer than 1,500.
- **reserve**: fewer than 500.

`status` is `github` in the snapshot, for the notice and **Settings**. `hourly` is one line in the log, written by `server/observe.ts`.

## What waits

`server/sources/pace.ts` says how long an older answer is enough, by the level and by what the project needs. The caches ask it as `rest`, and only for a caller with `late`. So an action, a step or a merge never gets an older answer because of the points.

- `follow` gets the projects where an agent works, and those where a step waits for GitHub (`waitingForGitHub` in `server/snapshots.ts`), at each overview. A project keeps its pace for 5 minutes after its last agent.
- `opened` is for the page of a project, and `clicked` for **Refresh**.
- With `needed`, a project where a step waits is read as often as ever, on each level. Only the list of pull requests has it. The steps read the rest themselves, without `late`.

In reserve, the lessons and the results are not read either.

## The limit

1. A refused request gives the end: `retry-after`, or the reset in the headers of a count without points. Without them, Ducky takes the end of a known count that is empty, then asks `rate_limit`, which is free. Only if all of these are missing does it wait one minute, then two, up to 15. The limit for too many requests at once does not use the hour.
2. The limit for the points holds every `gh` command. The one of the other interface holds only its own.
3. `uncheckedGitHub` in `server/messages.ts` is the note of a workflow, a plan, a lead's step or a final check that waits. While `points.held()` is set, a failed read never stops one. `heldAt` keeps this time out of the day that a final check waits for CI.

## Tests

`hub` in `server/sources/hub.fixture.ts` is a false GitHub with several repositories. It counts points like the real one, gives the headers, and refuses once they are used up. `server/snapshots-github.test.ts` runs an hour of a busy Ducky on it, and fails above 1,000 points. The formula for the cost is `pointsOf` in `github.fixture.ts`.
