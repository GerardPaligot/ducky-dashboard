# The plan of a Chief of Staff

The page calls it a plan. In the code it is a **roadmap**, because `plan` is already one [planned start](plans.md). `shared/schema/roadmaps.ts` holds its shape, and `shared/roadmaps.ts` the rules that both sides use.

## The conversation

1. A teammate of the kind `chief` leads the work. Its [conversation](chat.md) starts like the others, but a project has at most one. `chiefOfStaff` in `shared/chat.ts` fills its form.
2. `server/chats.ts` makes a random key for each start. The prompt that the owner reads has blanks for the command of Ducky and for the key. `fillLead` puts in the key, only for the agent. `giveCommand`, which `server/keys.ts` calls, then puts in the command and [a private file](workflows.md#the-key-of-a-check) in the place of the key. The table `leadKeys` holds a hash of the key. An agent that Ducky did not start has no key, so it cannot be linked to this teammate.
3. The key goes in `Authorization` and opens only `GET` and `POST /api/lead`, on this Mac. `server/access.ts` refuses it on every other route, also next to a valid page token. `server/routes/leads.ts` is the full list of what the agent can do. Do not add to it without a decision of the owner.
4. The key ends when the conversation is unlinked, replaced or gone from its tool, and while its teammate is deleted or has another kind.
5. `describe` in `server/leads.ts` makes the state of the project. It names each field, so a new field of the snapshot never reaches the agent by itself. It leaves out other projects, accounts, email addresses and keys. It says who merges in the project. The conversation itself can never merge, start or stop anything, also when its teammate does the final checks. It reads each [blocked agent](unblock.md) of the plans that run and the last answer of the agents that need the owner, whoever answers them, but it cannot answer them.

**Known limit.** The agent runs on this Mac with the rights of the owner, so it could read the page token like any program there. The key limits the way that its prompt gives it. It is not a sandbox. The other rules are only in the prompt.

## The proposal

1. `propose` in `server/roadmaps-answers.ts` checks the whole plan and answers with everything that is wrong. Nothing is stored and the owner sees nothing until it can work.
2. Each step holds the launch that the owner approves, made like the launch form makes it, with the steps of the [workflow](workflows.md). If the tasks of the project start with a [design](designs.md), the launch has its `designer`, which then gets the direction. `without` is the reason of the lead to leave it out. `launch` with `check` does the checks of a real start.
3. `version` is a digest of all that the owner approves: the prompts, the waits, the reasons, the text of the tasks, [when the reviewers are needed](workflows.md#when-a-reviewer-is-needed) and the steps that already started. Ducky makes the plan again when the owner opens the prompts or approves, and every five minutes. If the version is another one, the approval gets 409, and `changes` says on the card what is different.
4. A project has at most `planLimit` plans, which is 5, counting those that run and the proposals for new ones. [Several plans](#several-plans-in-a-project) says which plan a proposal is for. The plans of other projects do not count.
5. A plan has at most `stepLimit` steps that are not over, which is 30. `isOver` says that a step is over when it is done or left out. `misshaped` is the only check of this limit, for a proposal, an edit and an approval. A step has no limit for what it waits for, because it can also wait for those that are over.

## The run

1. The approval is one write of one record, in the table `roadmaps`. An older release ignores the table and starts nothing.
2. There is no second engine. `server/starts.ts` gives the planned starts and the waiting steps of the running plans as one list, and `server/plans.ts` starts both. `server/slots.ts` counts both.
3. Just before a step starts, `checkOthers` in `server/plans.ts` checks that no other agent works on its task, with the rules in `shared/occupied.ts`. The proposal and the approval check the same facts, which `server/others.ts` reads. A step has the condition `steps`. `checkBefore` reads what each step before it became, and asks GitHub about their merges only once none of them holds it back. A merge must be in `origin/HEAD` before the next step starts from it. A step that waits for `code` starts [before that merge](#a-start-from-code-that-is-not-merged-yet).
4. `follow` finds what became of a step that started, from its launch record, its workflow, its agent and the pull request of its branch. While its design is open, the step works or waits for the owner (`designOf`), and it is never done. If something does not answer, the step keeps its state. So a silence never starts or skips a step. After 4 hours of it, the step is `held` and needs the owner, as point 14 says. An agent without a pull request finishes its step only when it [says so](completions.md). With a question, or without an answer, the step needs the owner. The [evaluation of an idea](completions.md#the-evaluation-of-an-idea) finishes its step only with "Do it", a start by the owner or a completed task. `server/observe.ts` calls it before the planner, and it asks GitHub again for a pull request whose merge another step waits for. So that step starts in the check that sees the merge.
5. A step that needs the owner is `stopped`, `unconfirmed` or `held`. It holds only the steps that wait for it. `retry` gives a started step new IDs, because a launch ID is only for one start. `leave` lets the others go on without it. They then wait for what it waited for, see `withoutLeft`.
6. The launch record is the only proof of a start, as for a planned start. A start without an answer is `unconfirmed` and never happens again by itself.
7. A message goes out once, just after the approval. Its state is `unconfirmed` before it is sent, so a crash cannot send it twice or later.
8. A stop is one write that waits for nothing. The start checks the plan again just before it reserves its ID.
9. A new version during the run has `revises`. The steps that started stay in the plan, and the new steps take the place of the others. A step that the owner tried again stays too, unless the plan was stopped. A step that starts in the meantime changes the version, so the owner reads it again, and `prepare` checks the whole plan again with it.
10. `tick` needs the list of the agents only when a plan does. A proposal is compared every five minutes, also after a comparison that failed.
11. `ready` means that the pull request is open and nobody works on it. A question of the [final check](workflows.md#the-final-check), or about a [blocked agent](unblock.md), makes the step wait for the owner. A merge of Ducky counts as any other merge. `stepLabel` says **Ready to merge** only when `mergeRefusal` allows the merge.
12. The 14 days of a step start again each time a step of its plan is over. `movedAt` of the plan is that moment, and `changeStep` in `server/storage/roadmaps.ts` sets it. `since` does not move, because it also says which starts the owner already answered. `stateAt` is another moment: since when a step has its present kind of state. Only the page reads it, to say how long the step waits. It is not in the version of the plan, and no limit depends on it.
13. `decideStep` in `server/roadmaps-decide.ts` says what a step that started becomes. It only reads its facts, which `follow` collects.
14. A step without a workflow is `held` once its agent works for more than 4 hours (`agentHours`), without the time in which it waited for the owner. A workflow has [limits of its own](workflows.md#every-wait-and-repeat-with-its-limit). `unseenSince` is when Ducky could not check the step any more, its agent, its design or its pull request. After 4 hours, the step is `held` too. Ducky still follows both, so they go on by themselves once the agent ends or the check works.
15. A database restore takes the plans from the replaced database, because they say what the owner decided since. Without it, Ducky pauses all planned starts.
16. A step that waits for more than ten others raises the format of the database to 12, also when it could only get there once the owner leaves out other steps. An older release accepts that click, and then cannot read the plan. See `mostWaits` in `server/storage/format.ts`. A restore of an older copy shortens such a wait and stops the step, so the owner checks it. It drops a proposal with one.

## Several plans in a project

1. Every version of a plan has another ID. `topicOf` gives the one that stays: the `topic`, or the ID of a plan from before this field. The lead sends it in `changes` for a new version, or `name` for a new plan. Without both, the proposal is a version of the only plan that runs. `targetOf` in `server/roadmaps-target.ts` has every case.
2. `name` is absent in a plan from before, and `nameOf` then says "Plan". Only the owner changes a name. No name is in the `version`, so a rename never cancels an approval.
3. `conflictsOf` in `server/roadmaps-between.ts` keeps a task in one running plan, a name for one plan, and the limit. It waits for nothing. `approve` calls it before it compares the version, so that the owner reads the reason, and again just before the write, so that two clicks at once cannot both pass.
4. A step waits for one of another plan with `afterPlans`: the topic, the key and `until`. `joinedSteps` makes one list of all the running plans, with keys such as `<topic>/<key>`, and `misshaped` looks there for a circle. `prepare` reads the other plans again after its last wait. Without it, two versions could each be right alone and make a circle together.
5. `awaitedIn` in `shared/roadmaps.ts` is the only rule for such a wait, for the server and for the page. It is **met** when the step is done, finished, has its code or is merged, whatever became of its plan. There are two exceptions for `code`: a step that was left out, and one that needs the owner in a plan that does not run. Nobody would merge that code, so the step after it would wait forever. A plan that ended can have the same topic as a later one. Only the last plan that has the step counts, because an older one can have another task with its key. It is **lost** when it is not met, and the plan is gone or does not run, or the step is missing or left out. Otherwise it **waits**, also for a step that needs the owner, because the owner is asked there.
6. `loseWaits` makes a step with a lost wait `stopped` with `lost`. It runs right after a stop, a **Leave out**, an approval and a dismissal, and at the start of each `tick`. It reads only the records, so a crash or a pause loses nothing. The owner answers with `without`, which removes only the lost waits, or `leave`. `retry` is refused.
7. A new try of a step that started keeps no wait that is lost now, except one for code. The others were met before the first start.
8. `follow` gets the steps of the other plans that wait for this one as `waiters`. So a step without a pull request needs the owner when only another plan waits for its merge.
9. The 14 days of a step also start again when a plan in its `afterPlans` moves.
10. A dismissed plan stays in the table with `dismissed` while a step that did not start still reads a met wait in it, also a step of a proposal. Nothing shows it. `tick` removes it later.
11. `files` is a guess of the lead. `roadmaps-files.ts` compares it with what the running agents of the project changed on this Mac, and the page compares it with the guesses of the other plans. Nothing decides from it, and it is not in the `version`. What Git cannot read is `filesUnread`.
12. There is one queue for all the plans, in `server/slots.ts`. The step that waited longest starts first.
13. A release from before several plans reads only the first approved plan of a project. [A return](updates.md#the-plans-after-a-return) makes the database ready for it.

## A start from code that is not merged yet

`until` has three values, from the weakest to the strictest: `finished`, `code` and `merged`. With `code`, the step starts from the committed work of the other one. The approved prompts do not change, and hold the messages of the step `update` (`next.update`).

1. `whyNoCodeWait` in `shared/workflows-steps.ts` says why a project cannot have this wait, for the page, the server and the lead. `whyMerged` in `server/roadmaps-prepare.ts` refuses it for two tasks that block each other, at the proposal and again at the approval.
2. `checkBefore` in `server/plans-steps.ts` gives the steps whose code is needed in `early`, beside `commits`. A step that started early counts only once it is merged: `earlyDepth` in `shared/early.ts` is 1.
3. `joinStart` in `server/early.ts` finds the commit to start from. It takes the last commit of the branch, or the reviewed one while an agent works there. Several branches are joined with `tryJoin` and `commitJoin` of `server/git-joins.ts`, without a checkout. A conflict starts nothing, and the step waits for the merges.
4. `keepCommit` holds that commit with a reference below `refs/ducky/early/`, so Git cannot remove it. `finish` drops it. `dropStarts` drops those of the tasks that are over, after the removal of a worktree and before each early start.
5. `fillEarly` changes the prompt just before the start. It says which code the worktree has. With a design, the builder gets the start of the designer.
6. `run.early` has the start, the depth and `from`, the launches below it. [The review](reviews.md#a-start-from-code-that-is-not-merged-yet) and the step `update` read it. A **Try again** of the earlier step gives it new IDs, and `moveEarly` puts them there.
7. `opensLate` in `shared/state/steps.ts` says in the plan that a pull request [on top of another one](reviews.md#a-pull-request-on-top-of-the-one-below) waits until only one of several steps is not merged.
8. The first plan with such a wait raises the format of the database to 30, because an older release cannot read it.

## The page

With one plan, the tab **Tasks** has its card. With several, `PlanLines` has one line for each topic, from `planLines` in `shared/state/plans-between.ts`, and one is open at a time. Only the owner closes it. A version is above the plan that it changes.

`TaskRow` in `browser/components/` is the row of a task in the list and of a step in a plan, so both have the same columns. `shared/state/step-row.ts` says what the row of a step has: `nowOfStep` its one state, `actionOfStep` its button, `nextOfStep` the bots that no agent in the lists stands for, and `pullsOfStep` its pull requests. What the row leaves out is in `PlanStep`, the line **Plan** of the task. In a plan to approve, or if no list has the task, the plan also shows it under the row.
