# What the reviews teach

One agent reads the comments that the reviewers wrote on the merged pull requests, and what the owner wrote to correct a bot. It proposes rules for the project. The owner decides about each one, and another agent writes the accepted ones in one pull request. `shared/schema/lessons.ts` has the shapes, `shared/lessons.ts` the prompts and what a rule can hold, and `server/lessons.ts` the rest. [What came back after a rule](#if-a-rule-worked) has its own files. The start, the end and **Close** are in `server/proposals.ts`, and **Apply** and `reopen` in `server/proposals-writing.ts`. The [principles and goals](compass.md) and the [Gardener](garden.md) use them too.

The numbers of the reviewers in the **Results** tab are not part of this. They come from the [results](results.md), with `broughtIn` in `shared/results.ts`. Never count them in another place.

## From a click to a pull request

1. `POST /api/lessons` with `learn` starts one agent with the settings of the Assistant of the project, and not with its conversation. Its use is `lesson-finder`. `launch` accepts this use only with `learns` in its `planning`. The agent works in the [reading folder](garden.md#where-a-look-reads).
2. A lesson has the request ID of that launch. Only one of a project works or waits for the owner at a time. `turn` puts two requests about one project in a row.
3. It reads the pull requests that were merged after `read` of the last lesson, 50 at most. Only an answer sets `read`, so an agent that stopped does not lose them.
4. The agent asks `GET /api/lesson` with its key. It gets the IDs of the robot comments, what became of each one, the [corrections of the owner](#the-corrections-of-the-owner), the refused rules, and the command that reads the text. If GitHub does not give the comments of one pull request, the answer is 502, because the next lesson never reads that pull request again.
5. It sends its rules with `POST /api/lesson`. Ducky checks them again, and answers 400 with `problems` and `how` for what it does not take. The agent corrects them. If it ends without an answer that Ducky takes, the lesson stops, and the owner reads why. It also stops when its tool no longer shows the project. While the tool does not answer, the lesson goes on, and only then **Close** works on an agent at work.
6. `decide` keeps the answer and the words of the owner in the lesson. The page sends only new words, so that an old page does not bring back an old text. Nothing else changes until **Apply** or **Close**. The owner decides in the dialog `lesson`, which **Needs you** opens. Its cross only closes the dialog, and the button **Close** drops the proposals.
7. **Apply** opens the launch form. The request has `lessons`, the ID of the lesson, instead of a task, as a repair has `repair`. The prompt has only the accepted rules. `applying` gives the launch its `gate`, which refuses rules that changed since the form opened, and `keep`, which marks them as applied in the same moment as the launch is reserved. So two clicks are one pull request, and a start that fails gives the rules back.
8. Its agent opens the pull request itself (`opensItself` in `shared/workflows-steps.ts`), then the workflow goes on. The final check gets the rules from `describeCheck`, because no task has them. Only the owner merges (`byYou` in `stepsAfter`), also when the Chief of Staff merges the others, because the rules steer every later agent.
9. `reopen` shows the proposals again when that agent stopped before its pull request. It looks for one on GitHub first, forgets the refusals of that Apply, and dismisses the run so that nobody resumes it. No other lesson of the project starts before a pull request has the rules or the owner closes them, because it would hide them (`unwritten`). A pull request that was closed without a merge does not have them. Without a workflow, only GitHub knows that pull request, so the page asks and the server decides. Each lesson has its own run, so the next one never replaces the workflow of the last pull request.

## What the agent can read

- The findings of a [review in Ducky](reviews.md) come with their text, while Ducky still has it. The text of a comment on GitHub never goes through Ducky. The agent reads it with `gh`, and `ownComments` in `services/github/index.ts` writes the command: only the comments of the account of the owner that end with 🤖. A thread where a person wrote is not in the list.
- For a project of a team, it also gets [`teamRules`](#a-lesson-for-the-whole-team): the texts of the rules of other projects, as data, without their project, and the ID and the text of the lessons of the team.
- Its key opens `/api/lesson` and nothing else, only on this Mac, and only while the lesson works. The database has only its hash, in the table of the keys of the [final check](workflows.md).
- Ducky does not lock its tools. As for a reviewer, the prompt says that it changes and posts nothing.

## What Ducky checks

- A rule has comments from three pull requests, two corrections of the owner, or one with **Never again**. A change of a rule that [comes back](#if-a-rule-worked) needs no proof from the agent, because Ducky has its comments (`behind`).
- Each comment of a rule is in the list of these pull requests and was fixed (`fateOf` in `server/results-findings.ts`). Ducky counts them and makes the links, so a number is never what the agent says.
- The file is a path inside the repository.
- A text says in `why` why no check or test can do it. `ruleOrder` in `shared/lessons.ts` tells the agent to take the first way that works: structure, type, check, test, text. When a stronger way takes the place of a text, `replaces` names that text, and it goes away in the same pull request.
- No rule has six words in a row that the owner wrote (`copiesWords`). The problem never quotes them.
- `leakIn` refuses a link, an ID or a title of a task in Asana, a title of work that the owner wrote in Ducky, a secret, a path of this computer and an email address. It also checks what the owner writes, because the pull request shows it. It knows only common shapes of secrets. A title counts from 12 characters or three words. The titles come from the workflows and from the open tasks, which `server/titles.ts` reads in Asana for each answer, so the title of a completed task without a workflow is not known. When the project has its tasks in Asana and Asana does not answer, Ducky takes no new words.

## The corrections of the owner

`corrections` in `server/choices.ts` finds them: a change of a design, work sent back, a message to the final check. A click, a recommendation that was sent as it is, an answer to a question of an agent, a refused plan and the words of the Chief of Staff are none. The `runId` of one about a [result](results.md) is the launch of its agent. They also come from work that is not finished, which the [principles](compass.md#the-decisions) never read.

- `server/corrections.ts` is the only file that gives them to an agent: the latest 100, and each one with **Never again**. One that an accepted rule used does not come again, and one that a refused rule used comes only with **Never again**.
- One that is `kept` for the test of the principles never comes. `setAside` never picks one that an agent read, or one with **Never again**. **Never again** on a kept one releases it first.
- With fewer than three pull requests, **Learn from the reviews** still starts for one unused **Never again**, or for two unused corrections when one is newer than the start of the last answered lesson. It then saves `pulls: []`, so that the next lesson reads these pull requests. **Every week** still needs ten pull requests.
- `read` is always the time of a merge (`readAfter`). Never compare a correction with it.
- The tables keep only the marks. The text stays in the work, and a rule keeps only the ID and the time.

## A refused rule

`refusedRules` keeps it with its comments and corrections, and with their count when the owner refused it. A new rule in the same words is refused. The agent sends what is new about it in `again`, also when it is little, and Ducky adds it. With twice as many, or with a new **Never again**, the rule is proposed again with the same ID, if one of the five places is free. A refused removal has no comments, so it never comes back, except one with `changes`.

## If a rule worked

`server/lessons-rules.ts` follows the merged rules and counts, `server/lessons-changes.ts` checks what an answer says about them, and `shared/learned-rules.ts` has the states. The tables are `learnedRules`, one row for each merged rule, and `ruleLooks`, what each lesson found about each rule. They have numbers and IDs, never the text of a comment. The words of a rule stay in its lesson.

1. `follow` looks for the merge of the accepted rules, before each look and at most every six hours in `tick`. A row has the merge commit, the subjects and `before`, the numbers of the pull requests that led to the rule. A rule from an older version of Ducky gets its row in the same way.
2. The agent gets the rules in `followedRules`, and answers for each one in `followed`: a quote and its file, or `gone`. Ducky looks for the quote at `defaultCommit`, because the writer can change the accepted words. `hasWords` compares without the case, the spaces and the signs.
3. A pull request counts for a rule when `readStarts` says that its first commit is later than the merge, when the parent of that commit has the merge (`git.contains`), and when a review of the same subject has `findings: "known"`. The date leaves out work that was rebased, because its start has the merge then. The parent leaves out new work on old code. A start that Git does not have cannot count, and a Git that does not answer is 502. `subjectsOf` gives the subject from the use of the bot, never from its name.
4. `ruleStateOf` gives the state from these numbers. A comment that is about a followed rule, or that the agent is not sure about, can support no other rule.
5. A rule that comes back needs a proposal with `changes`, unless a refused one is kept or an accepted one waits for its merge. Ducky fills `replaces`, `today` and the comments of all looks. A removal needs as many returns as before, or more, also when a refused one comes back. A refused change comes back by `neededFor`, like a refused rule. It counts all the comments that the rule had at the refusal. Ducky cannot tell if a quote is of that rule, so `today` has the accepted words and the quote, and the owner and the writer see both.
6. When the pull request of a change is merged, the old rule gets its `end` and the new one starts at zero.

An answer saves its lesson, its looks and what changed in the rules in one transaction. When GitHub or Git does not answer, it is 502 and nothing is saved. `GET /api/lessons/rules` gives the list to the page, and the snapshot has only how many are in each state. `rulesInProject` gives the rules that the project has now. Use it, and never read the tables elsewhere.

`node scripts/rule-numbers.mjs <database>` prints how many pull requests could count for each rule. It is a command of the owner, for their own database. It reads a copy, asks no service, and prints only numbers.

## A lesson for the whole team

`server/team-lessons.ts` finds what several projects of one [team](team.md) learned, `shared/team-lessons.ts` has its pure rules, and `shared/schema/team-lessons.ts` its shapes. `createLessons` makes the engine and gives it back as `team`. The table `teamLessons` has one record for each lesson, also a refused one.

1. `describe` adds `teamRules` to `GET /api/lesson`: the rules of the other repositories of the team with the same owner, only their ID, `how` and text. `rulesInProject` gives them, so one that is not merged or that is gone never leaves. One that comes back, or in which `leakIn` finds something, stays too. `lessons` has the ID and the text of each lesson of the team with the same owner, also one that waits or that the owner refused, so that the agent finds the one that says it already. When anything fails, `teamRules` is absent and the lesson of the project goes on.
2. The agent answers `team`: its own followed rule, the IDs of the same mistake, and one general sentence. `check` reads all of it again and refuses an unknown ID or a text with `leakInLesson`. `borrowed` refuses a proposed rule that has the words or the name of another project, from the store alone.
3. `place` runs just before `lessons.change`, without an `await` between them, so two projects that learn at the same time make one lesson. `placeIn` says what it becomes: Ducky counts the repositories, never the agent. Two wait at most: `openIn` shows only the first ones when a hidden lesson can be decided again.
4. The snapshot has only the IDs, the team and the projects of the lessons that wait. Their text comes from `GET /api/lessons/team`, only for the page.
5. `accept` checks the text again and saves it with `personal` from the account of now, but the state stays `proposed`. The panel then opens the form of a bot, and only the usual save of a bot writes the line. Never write a bot from `/api/lessons/team`. `canLearn` leaves out a bot whose job is a skill, because it has no text. **Discuss** goes to the first project in the snapshot of the lesson, with only its saved text, because the rules below it are from other projects.
6. `settle` runs after each save of a bot or of a team, and in `tick`. It makes a lesson `accepted` when a bot of its team has the line, and `refused` when no bot has it any more.

The owner of a repository comes from `readOwner` at each use and is never cached. `ownersOf` is its only caller, and `ownerKey` the only form to compare. A project without a code service has no owner, and that is no failure. `reachOf` says who can get a lesson.

Each save of a team also goes through `teamProblem`, because a project can join or a bot can be copied after **Accept**. See [One computation](team.md#one-computation).

## Every week

`tick` runs after the workflows, each minute. It also looks for [merged rules](#if-a-rule-worked). The start without a click is in [`server/proposals-queue.ts`](garden.md#the-two-parts-to-use-again). A project that learns every week gets a lesson seven days after the last one, if ten pull requests were merged since. GitHub is asked at most once an hour for this, or again at the next check when it did not answer. Below [500 points](github.md#what-waits), it is not asked, so the lesson waits.

It starts without a click, so it waits like a [planned agent](plans.md): `held` in `server/slots.ts` holds it back for the switch, for its [account](quotas.md) and for a [place](workflows.md#the-limits). Its launch is `planned`, so it takes a place too. A click on **Learn from the reviews** takes the place of one that waits. That start counts in no limit, like every other click.

## An older release

The use `lesson-finder` and the run of accepted rules raise the format of the database to 16. A rule that is a structure or a type raises it to 32. The tables do not, and neither does a proposal with `changes`, because an older release ignores them. It reads the [lessons of a team](#a-lesson-for-the-whole-team) as normal instructions.
