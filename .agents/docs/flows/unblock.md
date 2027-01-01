# A blocked agent

An agent of a [workflow](workflows.md) can fail, or end its turn while its step is not done. So can the bot that writes a [design](#the-design), and an agent can also [wait inside its turn](#a-question-inside-a-turn). Ducky can start an agent of a workflow again once. The Chief of Staff can answer all of them, if the owner chose this in the project or in its [team](team.md). `shared/blocked.ts` has the text and the rules that both sides use, and `shared/schema/blocks.ts` the shape.

There is no second engine. `decide` in `server/workflows-decide.ts` still decides alone. It marks a decision with `blocked` when only the end of an agent keeps the step from going on. `advance` gives each decision to `unblock` in `server/unblock.ts`, which can show something else instead of it. The looks and the messages start with the same `start` as the steps, so they have the same limits, queue and gates.

1. `blocked` names the step: `code` when the agent left nothing that the default branch misses, also where the owner opens the pull requests, `open` when it opened no pull request, `conflicts` when they are still there after its turn, and `final` when it pushed nothing after "Send back". In a [review in Ducky](reviews.md) it can also be `commit` when the author named no commit that is ready, `review` when a reviewer ended without its review, and `fix` when a finding has no answer. On GitHub, `review` and `fix` come only when the agent failed. In a review in Ducky, `code` counts as `commit`, and not as `open`: `placeOf` says it. When Ducky asked for the pull request and there is nothing to send, the decision has `place: "open"`, and the block shows there. Its step stays `code`, because `open` would give the agent the permission to push. `design` is the step of a [design](#the-design). A turn that ended or failed has it, and `failed` tells them apart. So has one that [waits for an answer](#a-question-inside-a-turn). An agent that waits for a permission, was stopped or cannot be read has another decision, and stays with the owner. So does the answer "Ask you" of a final check. A tool says that an agent ended, and not that it failed, when the owner stopped it.
2. `whyOwner` in `server/blocks.ts` says why the owner answers: the setting of the project or of its [team](team.md), the switch of the workflow, work without a task, a plan that is not at work, or no teammate of this kind. `whyNotAgain` says why Ducky starts nothing again: only a project where Ducky merges by itself gives it that. It is read before each look, in the gate just before a start or a message, and at each request with the key.
   - A restart is a block with one event, `sent` by `ducky`. So it has the same record before the start, the same checks before the message and the same end as an answer. `goOnText` is its text.
   - A failed agent gets the restart first. One that ended its turn gets it only when nobody looks, because it can have a question. `wasRestarted` finds the restart of the same agent at the same step since the last answer of the owner. After it, the Chief of Staff looks, or the owner has the task.
   - Only `restarting` says on the page that this happens. The agent does not need the owner meanwhile.
3. A block is added to `run.blocks` before its look starts, with the answer of the agent. Its ID is the ID of the launch, which is a message in the [conversation of the task](talks.md). If the conversation never read it, the block gets another ID and is asked once more in another conversation. A message has its random ID in the event `sent` before it goes out. The launch records with these IDs are the only proof, so a crash or two checks at once start and send nothing twice. A message without a confirmation stops the workflow.
4. `changeBlock` writes a block only if it is still as it was read. `blockState` says where it is, from its answers and its last event. Nothing else says it. Only for who reads it, `withUnsent` marks each message without a launch record, so the page never says that it was sent.
5. Before a message, Ducky checks that the look has its answer, that no other agent works on the branch and that the agent did nothing since. The conversation can still work, because it writes nothing. `updatedAt` can change when somebody only opens the conversation, so Ducky then compares the text.
6. `answer.answers` has one entry for each question: `answer`, or `ask` with one of the reasons. With no `ask`, all of them go out at once. With one, the owner sends all of them: `answers` of the event has a text for each question, or one text answers everything. `inOneMessage` numbers them. The page folds the answers of the Chief of Staff, so the owner can send them without reading them. `isOfOwner` finds those, and the message names who wrote them. Else a text from outside that steered an answer would get the authority of the owner. The message has these words as quoted lines, then the approved prompt of the blocked step. So the agent keeps the permissions of this step. At `review` and `fix`, `giveKey` puts a new key in it, because the first one ended with the turn. For `code` there is no such prompt: the message refers to the permissions of the first message and forbids a push. The agent of a repair is the exception, because it opens its pull request itself.
7. After the message, the turn of the step is the one of this launch. The block is `over` when the step goes on, when the workflow stops, or when the agent stops again.
   While a tool, Git or GitHub does not answer, or cannot tell any more how the agent ended, the block stays as it is. An answer that comes during a check makes `changeBlock` fail, and the next check goes on from there.
   See [How a block ends](#how-a-block-ends).
8. A block that asks keeps the run `waiting` with `you`. The reply of the owner is an event `sent` by `you`, and goes the same way. It does not need the setting. If the owner does the work instead, Ducky asks for the pull request as usual, and the block is over.
9. `timesAnswered` counts the answers at a step since the last one of the owner. After `answerLimit`, the owner is asked.
10. Ducky tries to read the answer of an agent for 10 minutes, and to start a look or send a message for an hour. That time starts with the first error, so a queue or a Mac that sleeps does not use it. The hour does not count either while Ducky waits for the conversation of the task or tries to start it.
11. After a restore, `restored` is on each run that is not over. A blocked agent of such a run stops the workflow until Resume. A designer has no Resume, so its question goes to the owner. The setting stays only if the replaced database has the same choice. A project without its own choice does as its team, so `keepAnswers` gives it "You" if the replaced database had one, and `keepTeams` if the replaced database has it in another team or in none.

## How a block ends

`goOn` in `server/unblock.ts` looks at these in their order. Each one needs a proof from after the block, or the same block opens again at once.

| #   | When                                                                             | Ends as            | The proof                                                                                  |
| --- | -------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------ |
| 1   | At `code`, Ducky asked for the commit or for the pull request                    | on                 | `hasMoved`: the message has a later `createdAt` than the block, or than its last return    |
| 1b  | At `code`, the owner opens the pull requests, the turn is done and there is work | on                 | The work was missing when the block opened                                                 |
| 2   | An answer was sent, and the question inside the turn does not wait any more      | on                 | The tool says that the question was taken                                                  |
| 3   | An answer was sent, and the agent stopped again or the decision is another one   | again, on or ended | The launch record of that answer                                                           |
| 4   | The agent is not in its tool any more                                            | ended              | The tool answered, and does not list it                                                    |
| 5   | The question inside the turn does not wait any more, without an answer of Ducky  | changed            | The same as 2                                                                              |
| 6   | The agent works again                                                            | changed            | Its status                                                                                 |
| 7   | The decision is not about this block any more                                    | on or ended        | The decision. With a silence of Git or of the code service (`isUnclear`), nothing is known |
| 8   | The agent has another time and another text                                      | changed            | `isUnchanged`                                                                              |

`checkAgain` in `server/blocks.ts` also ends one, with a new final check.

A block that is over can come back while its agent did nothing, for example after Resume. `cameBack` in `shared/blocked.ts` finds it: the same step, agent, launch and commit, the same last activity or words, and no message to the agent since. `openAgain` then opens the last block again instead of a new one, with `back`, and asks the owner. So nobody looks twice at the same thing. After the owner asked to start the agent again, it is a new block.

An older release drops `place` and `back`, so the format of the database stays the same.

## When the owner does not answer

The time never gives a bot a merge, a permission, a plan or a task from outside. This table counts for [designs](designs.md#without-a-click) and [final checks](workflows.md#the-final-check) too.

| What waits                                                                              | Who can decide without the owner                                           | When    |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------- |
| A design to approve, or a blocked agent                                                 | The Chief of Staff, where the owner chose **You, then the Chief of Staff** | 4 hours |
| Its question about a design or a final check, when it recommends to send the work back  | Ducky sends exactly that message, once for each task                       | 4 hours |
| The same question about money, an account or a text that tries to choose the answer     | Only the owner                                                             | Never   |
| Its question about a blocked agent, or its advice to merge or approve                   | Only the owner                                                             | Never   |
| A merge, a permission, a plan, a pull request that the owner opens, a task from outside | Only the owner                                                             | Never   |

- `later` of a design, of its check, of a final check and of a block has the time, `until`. `passed` says that it was over. `createOwnerTime` in `server/overdue.ts` is the only clock. After a sleep or a restart, the owner has 15 more minutes, because they could not answer.
- `createMayPass` in `server/late.ts` keeps a task from outside with the owner, and counts for an hour. When Ducky cannot read who wrote it, no clock starts, and one that is over waits for the next check. It is asked before a clock starts and when it is over.
- The choice is in `answering` and `approving` as `later`. Only `server/storage/checks.ts` knows that it is stored as the owner with `then`. An older release reads a row of `answering` as the owner. It cannot read such a row of `approving`, so `setApprover` raises the format to `ownerFirst` (40), and a rollback uses the older copy of the database.
- `whyOwner` has all the other reasons, and `waitsFirst` says that the time is the only one. The block begins with an event `asked`, which goes away with `passed` in one change. So the Chief of Staff looks as if the block had just begun.
- `finalAdvice` and `designAdvice` in `shared/later.ts` say which questions send the work back. The event `sent` then has `late`. It is never the word of the owner, so it starts no new count. For finished work, only the check of each minute sends it, never the one after a signal.
- `wentLate` says that this happened to a task. Its one time is used, and only the owner merges it.
- An answer of the owner counts until the Chief of Staff has given its own.

## Nothing left to do

At the step `final`, a blocked agent can have nothing left to do. `canCheckAgain` in `shared/blocked.ts` says where this counts: not for work that stays on this Mac. The Chief of Staff then sends `nothingLeft` with its reason instead of `answers`, and the owner has the request of the same name, on the page and in the conversation of the task.

- `checkAgain` in `server/blocks.ts` ends the block with `check` and adds the event to the last final check, in one change. So a crash starts one check, and the agent gets nothing.
- For the Chief of Staff, that event is `outdated` with `unchanged`, which counts for `checkLimit`. For the owner it is `again`, which starts a new count, as `recheck` does.
- `commit` of a block is the commit of that final check. When the owner already answered the same agent, for the same reason and on the same commit, `wasAnswered` keeps the Chief of Staff and a restart away, also when the owner answered at the final check since. The workflow then asks the owner as without the Chief of Staff.
- An older release drops these fields, so the format of the database stays the same.

## How agents are told to ask

A new prompt must tell its agent how to ask. `shared/asking.ts` has the texts.

- `launchPrompt` in `shared/launch.ts` adds `askEarly` for a design and for each profile that edits: ask before the first file that depends on the answer, all questions together, and decide the small ones.
- The message that asks for the pull request, and the one that asks for the commit before a [review in Ducky](reviews.md), add `answeredBefore`, so that an agent does not ask again what was answered.

## The design

`workAt` in `server/works.ts` reads an open design as the run of its builder, at the first step, so `unblock` serves both. It also does so while a design changes that its builder [brought back](designs.md#a-design-that-cannot-work): that run waits, and the designer can ask something. `addBlock` and `changeBlock` then write to the design. `advanceDesign` in `server/workflows-questions.ts` makes the decision that `decide` makes for a run, and never starts the builder. The blocks stay on the design, and the page shows them in the history of the task.

- `follow` of `server/designs.ts` says what the designer does. A design without a file, whose turn ended and whose worktree is there, is blocked.
- A design that is written waits only for its [approval](designs.md#without-a-click), which is the work of `server/approvals.ts`. That file does nothing while a design has no file, so the two never act on the same state. Both take the queue of the workflow, and both write in the same conversation of the task. A designer that got a request for changes and ended without one has a file, so its last words go to the owner. `isWritten` and `mayAsk` keep this engine from asking a tool about its designer, and from another list of the agents.
- `leave` remembers that nobody but the owner reads these last words, so the page says **No design**.
- Ducky never starts a designer again by itself. The owner started it, and decides.

## A question inside a turn

An agent can wait inside its turn. `waitsWith` in `server/workflows-agents.ts` asks its tool for what, with `asking` of its adapter, and never guesses.

- Only Paseo has `asking`: it knows a question of Claude from a permission by its name, reads its parts in the log of the tools, and takes an answer with `reply`. It answers "unreadable" for a question of Codex, and for one that it cannot match. Orca has neither, so the note of the task says what to do and where.
- The block has `asked`, with the ID and the questions of the tool. The Chief of Staff gives one answer for each, no more and no less. `isUnchanged` compares the ID, not the time of the agent.
- Its launch record has no `previousUpdate`, because the tool takes only one answer for each question. If the same question still waits after `takesFor`, the owner is asked.
- The block is over once the tool says that this question does not wait any more, also while the turn goes on: `isTaken` in `server/unblock-facts.ts`. So a permission that the agent needs later is news again.
- `waitsWith` asks the tool once for each agent of a list, because each question starts its CLI.
- Such an agent takes no place in `server/slots.ts` until its answer goes out. Else it could keep away who answers it.
- `asksInTask` keeps the news away while the task handles the question of the agent. It is a mark of the agent, and [`decide`](progress.md) gives it the label **In a workflow**.

The table `answering` in `server/storage/checks.ts` has the setting, for an older release refuses a workflow with another field. The first launch of a look raises the format of the database to 17. `blockSince` in `server/storage/format.ts` says which format a block needs: 19 at `review` and `fix`, 20 for a restart, and 23 for a list of answers, a design or a question inside a turn. `answer` of the schema gives an answer from before the list its new form. A rollback to an older copy takes neither the blocks that the older release cannot read nor their launches.

## What is stored

The usual answers of an agent are never kept, see `server/routes/answers.ts`. A block is an exception: the owner has to see later what was asked and answered. The launch records and the logs have none of it. The page gets the end of a long answer.

## The key of a look

- `launch` calls `fill` just before the start, as for a [final check](workflows.md#the-key-of-a-check). The hash is in `checkKeys`.
- It opens only `GET` and `POST /api/blocked`, on this Mac. `GET` gives the facts of this blocked task. `POST` takes all the answers once. The same answer again is a success, and another one is refused.
- It ends with the answer, with the turn of the agent, with a newer block, when the run stops and when `whyOwner` has a reason.
- It gives no permission and starts nothing. Ducky sends the message after its own checks.
- **Known limit.** As for the other keys, it is not a sandbox. The agent runs with the rights of the owner, and only its prompt forbids the rest.
