# A test of a reviewer on known bugs

The owner sees if a reviewer finds more or fewer real bugs before they change it. One or two versions of the bot review the same old commits, another agent compares the findings, and Ducky counts. `shared/schema/bug-tests.ts` has the shapes, `shared/bug-tests.ts` the rules and the prompt, and `server/bug-tests.ts` the rest. "Trials" are the [test merges](conflicts.md), so say **bug test**.

## From a click to a result

1. `knownBugs` groups the findings of the [results](results.md) by problem. A group is a known bug if it was judged `bug` and one of its findings is fixed. The use of the bot that found it never counts, so the list is the same for each bot of the project. A finding that the owner marked in any test is one too.
2. The commit of a bug comes from the launch of its review, and the start of its change from its run or from the base of its pull request. Never use the merge base with today's default branch. After a merge commit, it is the reviewed commit itself.
3. `POST /api/bug-tests` with `start` only writes the record, with the request IDs of all its launches. `requestId` is the ID of the test, so a second click is the same test.
4. `tick` runs after the lessons. It starts at most one agent for all the tests, and `held` in `server/slots.ts` holds it back like a [planned agent](plans.md). The `gate` of the launch sets the job to `working`. A job without an assignment goes back to `waiting`, so a restart never starts the same work twice.
5. A review has the use `commit-reviewer`, with the prompt of the real use of the bot. Its launch has no bot, task, pull request or revision, so no other part of Ducky takes it for a review of that pull request. A Guardian also hears that the change can come from a fork, unless a workflow of Ducky made its branch.
6. When all the reviews of a case were sent, one agent compares them, with the settings of the Assistant (`finding-matcher`). When no review has a finding, no agent starts, and the case is compared with no rows.
7. A job that failed leaves its pull request out for each version.

`change` in `server/storage/bug-tests.ts` is the only way to write a record. It reads and writes in one step, because the page, a tick and an agent can change the same test.

## What must stay apart

- The findings of a test are only in its record. Never write them in `local`, in the results or on GitHub.
- The prompt of a review never says that it is a test, that bugs are known or that versions are compared. The prompts of two versions differ only in the instructions, the ID and the key.
- `describeComparison` gives no version, bot, model or launch. The label of each finding is random, and the list is in the order of the labels.
- `GET /api/bug-tests` gives no label before the case is compared.

## The keys

A review uses the access of a [review in Ducky](reviews.md), with `only: "test"`. The comparison has its own access, `compare`, for `/api/comparison` only. Both work while the test runs and their agent works. A stop writes the state first, so the keys end before the agents do.

## Worktrees and texts

`clearWorktree` removes the worktree of a job that ended, once the whole record of its agent was read and Git shows that nothing can be lost. It never forces, and says why it kept one. The rules of the page [Worktrees](worktrees.md) are not used here, because they keep a worktree for seven days.

`forgetTexts` removes the texts 90 days after the end of a test, but not those of a marked finding. The numbers stay.

## The same model

`sameModels` in `shared/same-model.ts` compares the bots of the review and of the final check with the Implementers of the project. `server/same-model.ts` gives it the model that the last agent with the same settings used, from the [costs](costs.md). An unknown model says nothing, and the answer changes no start.

## An older release

The two uses raise the format of the database to 27, with the first launch of a test. The tables do not, because an older release ignores them.
