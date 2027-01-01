# Results

What each bot brought to a project: its steps, its findings, the time and the rounds of each task. `shared/schema/results.ts` has the facts, and `shared/results.ts` has every number that follows from them, except those of the merges of each day, which are in `shared/merge-days.ts`. The page, the demo and the export share these files, so never add up a number in a component.

Ducky compares and never decides. Nothing here may start, skip or remove a bot.

## Which bot wrote a comment

All the reviewers write with the GitHub account of the owner. So `commentRules` in `shared/launch.ts` asks each one to end a finding with `<!-- ducky:<request ID> --> 🤖`. GitHub does not show the comment. `shared/marker.ts` is the only place that writes and reads this mark.

- The mark comes before the 🤖, because a robot comment is known by its end.
- It names the launch, not the bot. So it also gives the model, the instructions and the commit.
- `readThreads` in `services/github/findings.ts` reads it. The text of a comment never leaves that file. What leaves is the ID of the launch.
- A mark can also have the number and the kind of the finding. An older one has only the launch. The part of a finding of an Architect is in a mark of its own directly after it, so an older release still reads the first one.
- A mark counts only if its launch is a review of the same pull request. Anybody can copy one.
- A finding without a mark that fits has no `stepId`. The page says **Unknown**.
- `marked` in a launch says that its prompt asked for the mark. A workflow that was approved before the update does not have it, so its reviews are `unsure`.

To know the bot of a comment elsewhere, use `threads[].launch` of `readFindings`, then the launch.

## From an event to a row

1. `launch` keeps the account, the hash of the instructions and since when the launch waited. `server/storage/workflows.ts` adds a row to `runMoves` each time that a run waits for something else: a place, CI or the owner. The check of each minute notes it, and so does [the check after a signal](../architecture.md#a-change).
2. `observe` calls `follow` of `server/results.ts` each minute, in the background, except below [500 points of GitHub](github.md#what-waits). It notes the questions of the agents, the end of each launch, the commits that failed in CI, and the pull requests that changed.
3. `describeCheck` gives the IDs of the findings to the final check. It reads the findings at each request, because a thread can be resolved without a change of the pull request. `toJudge` takes this read, and stores it only when the pull request changed. `receiveVerdict` gives the list of its answer to `judge`.
4. The owner corrects the importance and the groups, and names the cause of a problem, with `POST /api/results`.
5. `show` puts the launches, the runs and these rows together at each request. The page asks GitHub for nothing. The panel of a task or of a pull request asks only for its own part, with `task` and `pulls`, and gets no cost and no list of final checks.

The bot of a message is the one of its agent. Only `readHistory` in `server/costs.ts` decides it, so the results and the costs agree.

Each row has a natural key, and writing it again changes nothing. So a restart, another version of a plan or a second read never counts twice.

## The numbers of a bot and of a project

`numbersOf` in `shared/results.ts` has the cost and the main result of a bot in a project. Its line in **Team** and its details read it.

- **One cost.** What a bot cost in some days is always `costOfBot`, from `/api/costs/project`. The steps have costs too, but they start at `resultSince` and count by their start. Never add them up for the cost of a bot.
- **The cost for each result** comes from the steps that led to these results. So a cost from before `resultSince` is not divided by results that Ducky did not record then.
- **A checkout can be in several projects.** Give `projectId` for the numbers of one project.
- **A final check** is a row of `results.checks`, and not an agent, because one conversation can have several. `checksIn` counts them. `isAlone` in `shared/final.ts` says which ones were decided without the owner, here and in the last answers below them. The checks can be from before `resultSince`.
- **`step`** is the step of the workflow. What a final check sends back is a `fix`, whatever agent gets it. The answer to a blocked agent has none.
- **The table of the reviewers** in **Team** reads `compareReviewers`. It has the order, who has enough pull requests, and what each row counts. Its link to the guide opens **Compare the reviewers of a project** (`guideAt` in `browser/lib/guide.ts`), so a new title of that section needs the new anchor there.
- **A comparison** of the cost for each result, or of the numbers of a project, needs `enoughPulls` in both periods, and `resultSince` before the first one. The whole cost of a bot only needs a complete cost in both periods.

## How long a step takes

The rows of the tasks and their cards show the time of each step at work, beside its usual time. `shared/step-times.ts` has the rules.

- **A chain** is a launch and the `block-fixer` launches after it of the same agent. They are the answers to its questions, a change of its design that somebody asks for, and the messages between the designer and the builder. The time between two of them is no work, as for a question. The next launch with another profile begins a new chain. A chain has the ID, the profile, the bot and the start of its first launch, and its time has no wait for the owner. `workedFor` and `resultsOf` count launches, so the numbers of the results can differ.
- **The server** gives the facts. `showTimes` in `server/step-times.ts` reads only what the steps at work need from the stores, and puts `times` in the overview: the steps at work with the two limits of their usual time (`usualOf`), and since when each workflow waits.
- **The page** computes the rest in `shared/state/step-time.ts`: the time until now, whether it is late (`isLate`), and which step a row shows. `waitsSince` in `shared/state/needs.ts` says since when something waits for the owner, for the rows and for **Needs you**. So the time moves without a request.
- **The history never goes to the overview.** Only its two limits do, without a title.
- The demo makes its `times` with `workingIn`, the same function as the server.

## The findings, for another feature

`results.findings(url)` has one row for each finding on GitHub, with the launch of its mark, what became of it, and the commit that fixed it. Those of a [review in Ducky](reviews.md) are only in `local.findings`. `findingsOf` joins both. `results.judgments(url)` has what the final check and the owner said, in rows of their own. `settledOf` puts them together:

- What the owner chose wins, also after another final check.
- The importance is the one of the problem. What the owner judged apart keeps its own when a later check puts it together. A finding of the bot that does the check has none, until the owner chooses. A move to another group is not such a choice.
- A later final check changes only the findings that it lists.
- A finding that the check adds to a group that the owner moved goes with it.
- `regroup` in `shared/results.ts` says what a move of the owner changes, for the server and the demo.

`fateOf` reads what became of a finding from its thread. `fixed` needs an answer such as "Fixed in 0123abc 🤖". Another robot answer is `refused`. A thread that is resolved without an answer is `closed`. A finding in the text of a review has no thread, so it stays `unknown`. For a finding of a review in Ducky, `fateIn` reads its answer instead.

`kind` is what the reviewer said, and the importance what the final check judged. `saidBug` and `missedBug` count where they differ, and a finding without one of them counts in neither. `unasked` is an improvement that nobody was asked to correct. It is not left open.

`part` is what an Architect gave, and it is never read from visible words. `byPart` in `shared/results-parts.ts` gives the rows under its reviewer. They add up to its row, because the findings without a part have a row too.

A list of the final check that does not fit is ignored as a whole: another shape, an ID that is unknown or that comes twice. The answer of the check counts all the same.

## What became of a merge

The chart of the merges in **How the work goes** has the rows of `mergeDaysOf` in `shared/merge-days.ts`. It counts a task by the same rule as `periodOf`, so its title and **Merged tasks** agree. `server/merge-days.ts` puts together the merged tasks, their pull requests and the reasons for `/api/costs/project`.

`server/aftermath.ts` reads the code service in the background, and `server/storage/aftermath.ts` keeps the answers in three tables:

- `landedPulls` has when each pull request was merged.
- `mergeProblems` has why a merge had a problem: `reverted` or `broke`, with the number or the commit that shows it. A row stays when the problem is repaired. Only a `broke` goes away, when the same commit passes later.
- `aftermathReads` has, for each repository, since when nothing is missing, until when everything was decided, and how the last read ended. A merge outside these two times, or a failure, makes the chart say **at least**.

`revertsIn` in `services/github/aftermath.ts` knows only the exact lines that GitHub and Git write. A title or a quote is not enough. The line of GitHub counts only with the branch that its **Revert** button makes, `revert-<number>-…`, because the author of a merged pull request can still change its text. A commit counts whatever its date is, because it can be pushed later. A merge broke the branch only when the commit decided before it passed. The rules of the checks are those of the health, `judge` in `services/github/health.ts`.

What the owner says is not there. It is in `resultCauses`, and in `resultWorkCauses` for a project without a code service, where the cause must be a finished work of the project.

## How GitHub is spared

- `stampOf` in `server/findings.ts` has what changes with the comments. `follow` reads a pull request only when its stamp is another one than in `resultPulls`. The page reads with the same stamp, so both share one answer.
- A pull request that left the lists is read once more, for the time of the merge, and again only when a review of it ends later. After a failure, Ducky asks again later and later, at most once a day.
- The size of a commit that fixes a finding comes from the Git of this Mac, where its agent made it. The list of the commits made each read of a large pull request slower. Without the commit here, the size is absent.
- `server/results.test.ts` counts the requests.

## What is not known

- `resultSince` is the moment of the update. Nothing from before it is counted, except the final checks.
- A review is `known` only if its launch asked for the mark, its agent finished, and GitHub was read more than two minutes later without a finding that nobody signed. Only then can it say that there was nothing to find. A review that posts nothing is `private`. A [review in Ducky](reviews.md) is `known` once its bot sent it, whether it posts on GitHub or not.
- An end is kept for good once the agent finished. One that failed or was stopped can go on, so its later end replaces it. When its tool does not answer, Ducky asks again later.
- A mark from a bot of another checkout of the same repository has no step here, so its finding is **Unknown**. Its own project has it.
- An agent that was archived before Ducky saw it at rest has no time of its end. The run still says how the step ended.
- The mark can be missing when an agent forgets it. Then the reviews of that time are `unsure`, not empty.
- `writersOf` in `server/suspects.ts` proposes the cause of a problem from the lines that a change takes away. `suggest` takes the merged commit from the default branch, or else the branch of the pull request. It asks only the Git of this Mac. A change that only adds lines has no proposal, and nothing is recorded without the choice of the owner.

## Privacy

The tables `result*` and `runMoves` hold numbers, categories, times and IDs. Never add the text of a finding, of a question or of a prompt, and never log one. The same is true for the three tables of the merges: the body of a pull request and the message of a commit never leave `services/github/aftermath.ts`.
