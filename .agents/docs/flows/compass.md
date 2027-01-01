# The principles and the goals of a project

Two files of the repository say how the owner chooses and what success is. In the code, the two together are the **compass**. An agent proposes them from the decisions of the owner, the owner accepts each line, and another agent writes them in one pull request. A blind test then compares what a bot chooses with what the owner chose.

| File                       | What it has                                                                                                                                               |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared/schema/compass.ts` | The shapes: a proposal, a test, the requests and the limits                                                                                               |
| `shared/compass.ts`        | Reading and writing the files, the three methods of the agents, and `compassProblem`                                                                      |
| `server/proposals.ts`      | The engine that the [lessons](lessons.md), the [Gardener](garden.md) and the compass share. It has no word about them. `-writing.ts` has the pull request |
| `server/compass.ts`        | The proposals: propose, decide, apply                                                                                                                     |
| `server/compass-check.ts`  | What an answer of the agent can hold                                                                                                                      |
| `server/compass-test.ts`   | The test, with its two agents                                                                                                                             |
| `server/compass-files.ts`  | The files of the default branch                                                                                                                           |
| `server/compass-counts.ts` | How often the bots named a principle                                                                                                                      |
| `server/choices.ts`        | The decisions of the owner, for any feature                                                                                                               |

## The files

- Only the default branch counts. `readCompass` gives `ready`, `missing`, `long` or `unreadable`. Only a `ready` file reaches a bot.
- `compassNames` in `shared/launch-compass.ts` adds the names of the files to a prompt just before the start, and `readsCompass` says who gets them. For the others, Ducky does not read the files. They are not in the prompt that the owner approves, so a plan stays valid when a file changes. A read that fails never stops a launch.
- `mustAsk` gets both paths as guarded files, so a pull request that touches one waits for the owner, also before the file exists.

## The decisions

`collect` copies the decisions of the owner from the runs, the designs, the completions and the refused plans, once their work ended. A refused rule is never one of them: the agent gets it only in `onlyForQuestions`. Each row says why it counts or not in `server/choices.ts`. A decision of the Chief of Staff alone is never one of the owner. What the owner does after the [evaluation of an idea](completions.md#the-evaluation-of-an-idea) counts too (`evaluation`): they start the work, close the task or leave it open. The last one counts before the work ends. These are never kept aside, because the prompt of who builds the idea has the evaluation.

| `use`        | Meaning                                                                 |
| ------------ | ----------------------------------------------------------------------- |
| `new`        | Nobody read it yet                                                      |
| `given`      | A proposal had it                                                       |
| `kept`       | Aside for the test                                                      |
| `correction` | The test showed that a principle is wrong, so the next proposals get it |
| `void`       | The owner said that it is wrong                                         |

`setAside` keeps one of three before a proposal starts, never one that an agent [read as a correction](lessons.md#the-corrections-of-the-owner), ten at most, chosen by the hash of the ID. `release` gives a kept one that no test can ask back as `given`, because only the owner makes one `void`. **`forPrompt` and `casesFor` are the only functions that give a text to the agents of the principles.** `forPrompt` never returns a kept one, and `casesFor` is only for the agent that writes the situations. A [correction](lessons.md#the-corrections-of-the-owner) reaches another agent only through `server/corrections.ts`, and never when it is kept. `server/compass-secret.test.ts` looks for the words of each kept decision in every prompt. A new prompt with words of the owner has to pass it.

## From a click to a pull request

1. `propose` asks GitHub for the ended pull requests, collects, keeps some aside, gets the latest commit, then starts `compass-finder` with the settings of the Assistant, in the [reading folder](garden.md#where-a-look-reads) at this commit. The files of the proposal come from the same commit. Without an answer of GitHub, nothing starts.
2. The agent reads and sends with its key at `/api/compass/agent`. `principlesFrom` says which decisions can prove a principle: `all` from five decisions and named comments of the owner together (`describe` counts only the decisions), `answers` when there are fewer and the owner answered a question, `none` otherwise.
3. Ducky refuses a source that it did not give, a number without what the command printed, a target, a refused line in the same words, and what `leakIn` finds. A comment counts only from somebody who can write in the repository (`trustedRoles`), because everybody can comment on a public one.
4. The owner accepts, changes, refuses, moves and answers. `compassProblem` says why **Apply** waits.
5. **Apply** uses the field `lessons` of a launch with the ID of the proposal, so its run, its name and its final check work as for the rules of the reviews. `asLesson` gives the form what it shows. `fillFiles` adds the exact text of each file, and the final check gets the same text from `writtenBy`. A file that changed since `base` stops the start. `paths` keeps the files of Apply, because the owner can choose others before the final check.

Only one proposal of a project works or waits at a time. It starts only with a click, so it counts in no limit.

## The test

`compass-writer` makes a situation of each kept decision, one time only, and `compassCases` keeps it. Then `compass-tester`, always a new agent, gets the principles and the situations with new IDs and options in another order. Ducky compares: `none` without a principle, or else `like` or `different`. The agent never sees a score. A result is old when its `version` is not the SHA-256 of the file any more. One of accepted lines counts too, until they change or the file does.

`corrections` adds to each `correction` the principle that the owner called wrong and what it led to. It stops once the file has other words for this principle.

No test gives a right. Nothing in `server/` reads its result to decide something.

## The numbers of a goal

A report has `goals` with `before`, `after` and the two commits. `goalRule` in `shared/final.ts` tells the final check how to read them, only when the project has goals. No code of the server runs the command of a goal. Try a change of this rule with the cases `goal-…` of `evals/final-check.mjs`.

## An older release

The three uses raise the format of the database to 27. The tables do not, because an older release ignores them.
