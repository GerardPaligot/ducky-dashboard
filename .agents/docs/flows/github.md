# The points of GitHub

GitHub gives the account of the owner 5,000 points for each hour. Ducky, the agents and the commands of the owner share them. Ducky first asks fewer questions, then slows down only what nobody waits for.

## Fewer questions

1. `services/github/pulls.ts` asks for the open pull requests of a repository in one query, `Pulls`, with their checks, threads and reviews. It is one request, whatever the number of pull requests up to 25, and its points depend on the size of the page. A repository with more has a second page, up to 50 pull requests in all, because GitHub often ends a query for 50 with an error. Only beyond 50 does a `Pull` query add those that the owner opened or must review.
2. The same answer has `marks`: the latest change of an issue, and the latest commit of the default branch with its checks. `mark` in `services/github/server.ts` compares them with the last ones. The issues are read again only when their mark changed, or after 5 minutes. The same is true for the health of a branch that passed, after 10 minutes. Any other branch is read every 2 minutes. While the page of the project is open, the issues are read every minute, because GitHub does not say that every link between two issues changed. [The pace](#what-waits) can make each of these longer.
3. Reads of single pull requests in the same moment go in one query, and so do the outcomes. `gathered` in `server/sources/cache.ts` does it for both.
4. `readAftermath` in `services/github/aftermath.ts` reads what became of the merges in lists, `Aftermath` and `Mainline`, and never asks for one pull request after the other. `server/aftermath.ts` asks at most every 10 minutes, and only when the default branch changed, when something was not decided yet, after a failure, or after 6 hours. While nobody can say what the default branch is at, it asks every 10 minutes. It asks from the end of the last read. GitHub ends a query for the checks of too many commits with HTTP 502, so that query is then asked in two halves. The names that merged pull requests take back are limited for each one and for a read, because an author can still change the text of a merged one.
5. `through` in `services/github/limits.ts` gives two callers that ask the same within a second one answer. A write ends this, because what was asked before it is wrong after it.
6. The reads of one repository share calls: branches with `readBranches`, issues with `createFindIssue`, numbers with `gathered`. A read of one also starts the others of that repository that are due, or past half of their time (`together` in `server/sources/cache.ts`), so that they come to share a call and no answer is kept longer. A new read of many items of one kind uses both.

Every query asks for `rateLimit { cost }` and has a name. A query without a name counts with the name of its command.

## What is left

`services/github/points.ts` learns the points from the headers of each answer, which `run.ts` gets with `gh api --include`. `gh api rate_limit` is not enough: GitHub counts one account in more than one place, each with its own end, and this command shows only one of them. The lowest count decides.

- **normal**: 1,500 points or more, or not known yet.
- **saving**: fewer than 1,500.
- **reserve**: fewer than 500.

`services/github/limits.ts` makes the contract `Limits` from them. `server/sources/limits.ts` keeps one for each service that has a limit. Their `status` is `points` in the snapshot, for the notice and **Settings**. `hourly` is one line in the log for each, written by `server/observe.ts`.

## What waits

`server/sources/pace.ts` says how long an older answer is enough, by the level and by what the project needs. The caches ask it as `rest`, and only for a caller with `late`. So an action, a step or a merge never gets an older answer because of the points.

- `follow` gets the projects where an agent works, and those where a step waits for GitHub (`waitingForCode` in `server/snapshots.ts`), at each work refresh. A project keeps its pace for 5 minutes after its last agent.
- `opened` is for the page of a project, and `clicked` for **Refresh**. A click also ends the 5 and 10 minutes above.
- Each read says what it is for. The list of pull requests, the single pull requests of agents and the outcomes are `pulls`. The branches and the findings are `step`. The issues and the health of the default branch are `page`.
- A project where a step waits has its `pulls` and `step` reads as often as ever, on each level, also below 500 points. The steps read the rest themselves, without `late`.
- At the normal level, a quiet project has its `pulls` reads every minute too, and the others after 5 minutes. Below 1,500 points, all of them wait 15 minutes.

`server/shown-work.ts` looks for the work of an agent that just ended, so that a workflow need not wait two minutes. It reads one pull request and its findings every 15 seconds, every 30 below 1,500 points, and not at all in reserve or during a limit.

`server/updates.ts` prepares an [update](updates.md) only at the normal level.

In reserve, the weekly lessons, the merges of the accepted [rules](lessons.md#if-a-rule-worked), the looks of the Gardener after merges, the results and what became of the merges are not read either, and the page shows the last updates of Ducky that it knows.

A [pause](services.md#a-pause) changes no pace. When every project of a repository paused **Code**, the gate refuses the reads of its code before they start, and the last answers stay. The issues are the **Tasks** of a project, so they keep their pace.

## The limit

1. A refused request gives the end: `retry-after`, or the reset in the headers of a count without points. Without them, Ducky takes the end of a known count that is empty, then asks `rate_limit`, which is free. Only if all of these are missing does it wait one minute, then two, up to 15. The limit for too many requests at once does not use the hour.
2. The limit for the points holds every `gh` command. The one of the other interface holds only its own.
3. `unanswered` in `server/messages.ts` is the note of a workflow, a plan, a lead's step or a final check that waits. While `limits.held()` gives a limit, of any interface, a failed read never stops one. `heldAt` keeps this time out of the day that a final check waits for CI.

## Tests

`hub` in `services/github/hub.fixture.ts` is a false GitHub with several repositories. It counts points like the real one, gives the headers, and refuses once they are used up. `server/snapshots-github.test.ts` runs an hour of a busy Ducky on it, and fails above 1,000 points. The formula for the cost is `pointsOf` in `github.fixture.ts`.
