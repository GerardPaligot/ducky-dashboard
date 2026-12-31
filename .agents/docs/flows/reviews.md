# A review in Ducky

A project can have its review on this Mac, before the pull request. The run is a normal [workflow](workflows.md), with the same `start`, gates, limits, queue, conflicts, final check and merge. Only the order of the steps changes, and the place of the findings. `shared/local.ts` has the words, the prompts and the summary, `shared/schema/local.ts` the shapes, `server/local.ts` the decisions and `server/reviews.ts` what the agents read and send.

## The choice

- `POST /api/workflows` with `place` saves where the bots of a checkout review, and if the pull request gets a summary. The table is `reviewPlaces`, because an older release refuses a workflow with another field. Without a row, `reviewPlaceOf` gives GitHub. [A team](team.md) has a place too, for the projects that follow it.
- The choice of one task is `next.local`, the message that asks for the commit. Its presence is the choice. The server builds the steps again with it, so a later change of the project moves no task. A step of a [plan of the Chief of Staff](roadmaps.md) takes the choice of the project.
- A [repair](health.md#the-repair) and the run that applies [rules](lessons.md) stay on GitHub, because their agent opens the pull request itself. So does a task without a reviewer.
- `run.local` is on each run of this kind that the page gets, and on no other one. Ask it, never the setting.
- In a project [without a code service](alone.md), this is the only place, and the run ends without `open`.

## The steps

`followLocal` takes the place of `follow`. It has no side effect, and goes forward from the first step each time.

1. `commit`: the author gets the message through [`publish`](publish.md). It pushes nothing. `readReady` takes the commit that the last line of its answer names, and only when the worktree is clean, at that commit and beyond the default branch.
2. `review`: every reviewer starts at `run.local.commit`. `chooseFirst` in `server/workflows-choice.ts` reads the changed files from Git. Only a row in `localReviews` says that a bot reviewed. A bot that ended without one failed, however its turn ended. **Resume** gives a new launch to each reviewer that did not send its review and whose agent does not work, also when a restore lost the record of its launch. The corrections can start during this step, once no reviewer works in the folder of the author or will start there. `correctsNow` in `server/local.ts` decides it from the facts of this check alone, and `worksInFolder` says who shares that folder. An unknown place counts as that folder. The decision then has `during`, and the step stays `review` until every reviewer ended. An older release, a restore and **Resume** know only this meaning of the step, and nothing after it may start before.
3. `fix`: one message has all the findings without an answer that no earlier message had. The first one can already go out during `review`. While its reader works, later findings wait, and go together in the next one. A bot that fixes them works only in the worktree of the author, which `findLocal` finds, because the branch can be in no second one. Without that worktree, `launch` starts nothing: the step waits if the worktree is busy or unreadable, and otherwise the owner is asked. `sends` stores each message before it goes out. A finding that comes later gets one more message. When an answer is missing, `unanswered` is true and the owner chooses `resend` or `anyway`. When nobody can fix them, `sends` is empty and only `anyway` is left. A message that could not start keeps the reason in `failed`, and Ducky does not try it again before the owner acts. A reason that can pass by itself is not kept.
4. `open`: `reviewSummary` fills the blank of the approved prompt. It shortens the texts before it leaves a finding out. `reviewedIn` gives the same summary to **Open PR** once the review is over, whichever agent sends the work. The approved prompt says if there is one, and the setting of the project only where the owner opens the pull requests. After **Stop**, there is no summary, but the author still sends the commits of who fixed the findings. An open secret holds this step, and the button of the owner too. After a click on **Open PR**, `opening` is the turn of that agent, so the run waits for nobody until it ended.

A task that started from code that was not merged yet has the step [`update`](#a-start-from-code-that-is-not-merged-yet) before `open`.

The owner can open the pull request earlier. Reviewers that share the worktree do not hold back **Open PR**, as long as the worktree is clean at the reviewed commit. The review then goes on in Ducky.

`isBehind` waits until GitHub has the reviewed commit and those of the fixes. A rebase or a squash replaces them, so the owner can accept the last commit of the pull request: `anyway` with `head`. `accepted` keeps this one commit, apart from the consent about the missing answers, and another push asks again.

`runOfPull` finds the run of a pull request by its address, for the prompt and for the key. Another review of it, also by hand or from another project of the same repository, then writes in Ducky. Before the author committed the work, such a review is refused.

An open finding or an open secret also stops a [merge without a click](merge.md#without-a-click). `whyHeld` says why. A finding or an answer that is newer than the start of the last final check gives `again`, so another check reads it first. The gate just before the merge looks at this too.

A reviewer that the owner starts while another one has not ended joins the present review. It reads `run.local.commit`, also when the corrections already started, and does not wait for them. One that starts after every review ended is `late`: it waits for whoever fixes the findings, and for an answer of the Chief of Staff to a blocked agent. It then reads what that left. `bringBack` in `server/workflows-reviews.ts` decides which one it is.

## A start from code that is not merged yet

A step of a [plan](roadmaps.md#a-start-from-code-that-is-not-merged-yet) can start from the work of another one. Its run has `early`. Until `early.end` is there, the default branch lacks code that the branch has.

- `ownStart` and `ownChange` in `server/own-changes.ts` give the changes of the task alone, for the reviewers, the rules, the lists of files and the check of the findings. Never compare such a branch with the default branch by hand.
- `update` comes between `fix` and `open`. `toUpdate` in `server/local.ts` decides it from two facts of `server/early-updates.ts`: `readEarlier` says what the earlier work became, and `readUpdate` whether the branch has the merged code. Git alone answers the second one. The end of an agent proves nothing.
- `way` is `merge` when the merged code still has the commits of the start. After a squash or a rebase it is `replay`: only the commits of the task move, so their IDs change. `movedIn` finds the new ones with `markOf`, and `moveCommits` writes them in the findings, the reviews and the reports. A mark contains the address of the author, so it stays in memory.
- `early.sends` has each message before it goes out, with a random ID. Its launch record is the proof, as for `sends` of a fix. When Ducky expects a conflict, `fixer` gets the first message and `author` the second one. `early.conflicts` keeps the files of the conflicts, because **Resume** clears `sends` and Git says nothing after a solution by hand.
- `finish` moves the commits before it writes `early.end`, so a crash in between does all of it again.
- `heldEarly` in `server/reviews.ts` refuses **Open PR** until then, also after a stop. If the owner opened a pull request by hand, `end.way` is `pull` and the usual fix of the conflicts does the rest.
- With `early.opens`, the pull request opens [on the one below](#a-pull-request-on-top-of-the-one-below) before that merge.
- When the earlier work is lost, because its pull request was closed or its step left out, the run waits for the owner. A silence of Git or GitHub changes nothing.

## A pull request on top of the one below

A project of the table `stacking` opens the pull request of an early task on the branch of the one before it. `joinStart` writes the choice in `early.opens`, so a later change of the setting does not touch the task. `GET /api/stacks` says if a project can have it.

1. `readEarlier` answers `open` when exactly one earlier step is not merged, and its pull request has the merges of the others.
2. `readStack` in `server/early-stacks.ts` reads the facts, only while no agent of the task works. `followStack` decides from them without a read. The first line that fits counts, and `early.start` is the only truth for where the own commits begin.
3. A merge commit after `early.start` stops every replay, push and message, because a solution in it could be lost. One in the branch below is before `early.start` and stops nothing.
4. `replayOnto` moves the own commits in a temporary worktree, so no branch and no worktree of a task moves. A conflict changes nothing, and goes to the bots with the message of `update`. Their solution moves `early.start` and sets `stack.unsent`, so its push waits for the same conditions as every other update.
5. `early.stack.push` is saved before the push, and removed after the records moved, so a crash at any point goes on with the same push. `refs/ducky/push/` keeps its commit.
6. `pushOver` in `server/git-remotes.ts` is **the one exception to the rule against a force push**. Only Ducky does it, only on the branch of the early task, and only with `--force-with-lease=<branch>:<commit>` and the commit that it read. It refuses the default branch and the long-lived ones. No prompt allows a force push.
7. After the merge below, GitHub updates the branch of a linked pair. `adopt` accepts its result only with the same files and the same marks of the commits. After two minutes without it, Ducky does the update.
8. An approval that the rules would remove holds back the update. `dismisses` is undefined when nobody can read the rule, and counts as yes. GitHub enforces no rule in a private repository of a free plan and answers 403 there, which counts as no rule. `approvalLost` keeps that an update removed one.

The first run with this choice raises the format of the database to 34.

## The findings

- The snapshot has only counts. The page reads the texts with `GET /api/workflows/:id/findings` when the owner first opens the line **Review comments** of the [task](task-screen.md), and again when the counts change.
- The ID of a finding is its launch and its place in the list, so a repeated request adds nothing.
- An agent wrote each text. The page shows it as text, never as Markdown or HTML. In the pull request, it is inside a fence, so a name, a number or an address links to nothing and notifies nobody. About a secret, the summary gives no place, no text and no reason. In a prompt it is data.
- Ducky refuses a text with a secret, a path of this Mac, or a title or link of a task in Asana. The title of work that the owner wrote in Ducky counts too, but not in a project without a code service, where only the owner reads the review. The name of a file is checked in the same way. Only the files that Git has at the reviewed commit, or that the change removed, can look like an ID or a secret.
- The titles are those of the [lessons](lessons.md), from `server/titles.ts`. When Asana does not answer, the agent has to send the same again. A project without its tasks in Asana reads no list.
- No text has a control character, a mark that turns its direction or another invisible one. An emoji can still join its parts.
- The texts, the files and the reasons are removed `findingDays` after the end of the task. `runMoves` has this time, so a [restore](updates.md) takes the rows of each run that it takes. The type and the answer stay.
- `secret` stays open after the fix until the owner sends `replaced`. The reviewer or the bot that fixes it can set it.

## The kinds and the proofs

- `shared/schema/finding-kinds.ts` has the kinds, and `shared/finding-kinds.ts` the rules that `launch` adds after the approved prompt of each use that reviews. So the approved prompts and their limits do not change. `kinds` in the launch record says that its agent got the rules. A review without it can still send findings without a kind, and these are corrected as bugs.
- A bug needs a `proof`, with one of three ways. A secret is always a bug, and needs none. `problemsOfFinding` says what is wrong, for a review in Ducky and for a [report](workflows.md#the-reports).
- `corrects` of `reviewPlaces` is the choice of the checkout, and `corrects` of the run the one of the task. It is copied at the start, also of a design, or at the approval of a step of a plan. Absent means all. Never ask the setting for a run.
- With `bugs`, `server/reviews.ts` stores `toRead` on each improvement. `isHeld` is true until `askedAt` or an answer. A held one is not in `open`, so it holds back nothing: no message, no pull request and no merge.
- `POST /api/workflows` with `improve` sends the chosen ones. In Ducky, it sets `askedAt`, and the usual `fix` does the rest. On GitHub, see [the improvements in the text of a review](findings.md#improvements-on-github).
- The proof goes away with the texts. An older release ignores the new fields and shows a held one as open, so the format does not change.

## The parts of the Architect

- `shared/schema/parts.ts` has the parts, and `shared/parts.ts` their limits, their rules and the check of what an agent sends. No other file has the limits.
- `stepsAfter` gives an Architect the parts that no other reviewer of the task has. A review that the owner starts by hand has all three.
- The approved prompt alone says which parts are asked: `partsIn` reads them from its headings. A prompt from before the parts has none, so its agent hears no new rule and `problemsOfParts` checks nothing. `partsAsked` also gives none for a proof that the final check asks for.
- `giveKinds` adds the rules of the parts after those of the kinds, at a start and after a block. `parts` in the launch record keeps what was asked.
- The server refuses a finding without a part, one over the limit, or a report without a row for each part. A secret needs a part, but does not count in the limit.
- An Architect does not try a removal. `removalRule` tells who corrects its finding to run the checks after it.
- `onlyWithDesign` in `shared/workflows-bots.ts` says if an Architect has only the architecture. Only then it needs a design.
- `coveredBy` in `browser/lib/coveredParts.ts` finds the reviewers whose part the Architect can take. The click saves the workflow without them.

## The keys

- `launch` writes a new key in the prompt just before the start, as for a [final check](workflows.md#the-key-of-a-check). The agent gets [a private file](workflows.md#the-key-of-a-check) with it, not the key. The database has only its hash.
- The key of a reviewer opens `/api/review`, and so does the key of each bot that only sends a [report](workflows.md#the-reports). A reviewer in Ducky sends its report beside its findings. The key of who fixes opens `/api/fixes`. Each works for its own launch, while that agent works, on this Mac and through the socket of any [other computer](computers.md#the-keys) that is connected. The page token opens neither.
- The key of a reviewer that is a step also needs the run at `review`. The one of a review that the owner started by hand, or that the last final check asked for, works at any step. The key of who fixes works while its message is the last one, whatever the step is, because a later reviewer can start meanwhile. Neither works after the owner ended the workflow.
- The first answer counts. The same one again is a success, and another one is refused.
- **Known limit.** It is not a sandbox. The agent runs with the rights of the owner. Ducky gives it no way to comment on GitHub, and only its prompt forbids it to go around that.

## What else reads them

- The [final check](workflows.md#the-final-check) gets each finding with its answer. It gets the `note` of a review too, which only a prompt from before the reports asks for.
- The [results](results.md) and the [lessons](lessons.md) read them beside the comments of GitHub, once the pull request is known. The ID of a comment on GitHub is a number, and the one of a finding is a text.
- A [blocked agent](unblock.md) can also be at `commit`, `review` or `fix`. `placeOf` needs to know if the run is in Ducky, because the step after `code` is another one.
- An older release cannot read these runs, so the first one raises the format of the database to 19.
