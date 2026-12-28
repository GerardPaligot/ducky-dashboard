# A blocked agent of a plan

An agent of a [plan](roadmaps.md) can end its turn while its step is not done. The Chief of Staff can then answer it, if the owner chose it in the project. `shared/blocked.ts` has the text and the rules that both sides use, and `shared/schema/blocks.ts` the shape.

There is no second engine. `decide` in `server/workflows.ts` still decides alone. It marks a decision with `blocked` when only the end of an agent keeps the step from going on. `advance` gives each decision to `unblock` in `server/unblock.ts`, which can show something else instead of it. The looks and the messages start with the same `start` as the steps, so they have the same limits, queue and gates.

1. `blocked` names the step: `code` when the agent left nothing to send, also where the owner opens the pull requests, `open` when it opened no pull request, `conflicts` when they are still there after its turn, and `final` when it pushed nothing after "Send back". In a [review in Ducky](reviews.md) it can also be `commit` when the author named no commit that is ready, `review` when a reviewer ended without its review, and `fix` when a finding has no answer. There, `code` counts as `commit`, and not as `open`: `placeOf` says it. Only a turn that ended well has it. An agent that waits, failed or was stopped has another decision, and stays with the owner. So does the answer "Ask you" of a final check.
2. `whyOwner` in `server/blocks.ts` says why the owner answers: the setting, the switch of the workflow, a plan that is not at work, or no teammate of this kind. It is read before each look, in the gate just before a start or a message, and at each request with the key.
3. A block is added to `run.blocks` before its look starts, with the answer of the agent. Its ID is the ID of the launch. A message has its random ID in the event `sent` before it goes out. The launch records with these IDs are the only proof, so a crash or two checks at once start and send nothing twice. A message without a confirmation stops the workflow.
4. `changeBlock` writes a block only if it is still as it was read. `blockState` says where it is, from its answer and its last event. Nothing else says it. Only for who reads it, `withUnsent` marks each message without a launch record, so the page never says that it was sent.
5. Before a message, Ducky checks that the look ended, that no other agent works on the branch and that the agent did nothing since. `updatedAt` can change when somebody only opens the conversation, so Ducky then compares the text.
6. The message has the words of the Chief of Staff as quoted lines, then the approved prompt of the blocked step. So the agent keeps the permissions of this step. At `review` and `fix`, `giveKey` puts a new key in it, because the first one ended with the turn. For `code` there is no such prompt: the message refers to the permissions of the first message and forbids a push.
7. After the message, the turn of the step is the one of this launch. The block is `over` when the step goes on, when the workflow stops, or when the agent stops again.
   While a tool or GitHub does not answer, or cannot tell any more how the agent ended, the block stays as it is. An answer that comes during a check makes `changeBlock` fail, and the next check goes on from there.
8. A block that asks keeps the run `waiting` with `you`. The reply of the owner is an event `sent` by `you`, and goes the same way. It does not need the setting. If the owner does the work instead, Ducky asks for the pull request as usual, and the block is over.
9. `timesAnswered` counts the answers at a step since the last one of the owner. After `answerLimit`, the owner is asked.
10. Ducky tries to read the answer of an agent for 10 minutes, and to start a look or send a message for an hour. That time starts with the first error, so a queue or a Mac that sleeps does not use it.
11. After a restore, `restored` is on each run that is not over. A blocked agent of such a run stops the workflow until Resume. The setting stays only if the replaced database has the same choice.

The table `answering` in `server/storage/checks.ts` has the setting, for an older release refuses a workflow with another field. The first launch of a look raises the format of the database to 17. A rollback to an older copy takes neither these launches nor the blocks, because the older release cannot read them.

## What is stored

The usual answers of an agent are never kept, see `server/routes/answers.ts`. A block is an exception: the owner has to see later what was asked and answered. The launch records and the logs have none of it. The page gets the end of a long answer.

## The key of a look

- `launch` calls `fill` just before the start, as for a [final check](workflows.md#the-key-of-a-check). The hash is in `checkKeys`.
- It opens only `GET` and `POST /api/blocked`, on this Mac. `GET` gives the facts of this blocked task. `POST` takes one answer. The same answer again is a success, and another one is refused.
- It ends with the answer, with the agent, with a newer block, when the run stops and when `whyOwner` has a reason.
- It gives no permission and starts nothing. Ducky sends the message after its own checks.
- **Known limit.** As for the other keys, it is not a sandbox. The agent runs with the rights of the owner, and only its prompt forbids the rest.
