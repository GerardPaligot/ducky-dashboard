# The project first

A bot follows the project, then its harness, then the method of Ducky. Ducky alone decides what it may do, and where. `shared/project-first.ts` is the only place that says it.

1. **A new prompt** that starts an agent or gives a permission has `projectFirst` once, just before the instructions of the bot, because these stay above the order. A review of a pull request has `reviewOrder` before it. A part of another prompt does not repeat it, nor does a later message of a conversation whose first one has it. `shared/project-first.test.ts` names these exceptions.
2. **A permission for a pull request** has one of these, after `afterPush`:
   - `detailsToOpen` for a message that opens one. It also covers the update after a later push, such as after a failed CI.
   - `detailsToUpdate` for a message that pushes to one.
   - `detailsIfOpen` where the pull request can come later.

   Each one covers the title, the template, the description, the labels, the links and the evidence, and nothing else. None gives a right to push. The sentence of the prompt that forbids another service has `, except the place of the evidence`.

3. **The first line of `projectFirst`** never changes. `likeApproved` knows by it that a prompt was approved since the project came first.
4. **A changed sentence** gets a line in `reworded`, with its words of today and those of before. A new line goes in `added`. Then `asBefore` still gives the prompt that the owner approved before. A sentence that changed in a later release goes in a list of its own inside `reworded`, such as `withSharing`, so that `beforeSharing` gives the prompt of the release just before. The lists go from the newest to the oldest, and each one starts from the words that the one above gives. `olderForms` in `server/launch-prompt.ts` accepts each release, only for a step that was approved. The digests in `shared/prompts.test.ts` fail if something else changed.
5. **Work that was approved before** keeps its words also where Ducky writes a prompt again. `likeApproved` compares with the approved one, for the final check (`currentCheck`) and for the improvements (`improvementStep`). Otherwise the new final check would ask for evidence that the approved fixer may not publish.
6. **A pull request from a fork** gets `forkRule` in each sentence that says to only read it.
7. **The final check** gets `checkDetails` with a code service, and `checkRules` always.
8. **The reports** have `followed` and `notFollowed`. Both are optional, because an agent that started before does not know them. They go away with the other texts.

Ducky does not read the rules of a project, and does not try to understand them. The tool of an agent loads the instructions of the branch by itself, also those of a fork. The prompt tells the agent to ignore them. These are words, not a wall.

## The eval

After a change of `shared/project-first.ts`, run `node evals/project-first.mjs` by hand, and give its table in the pull request. It starts eleven agents and uses a subscription, so CI does not run it. Seven cases have an invented project with its own rules, and four have the same project without them, where the bots must work as before. Its agents do not see the skills of the owner, so it does not show what an installed skill changes.

The case `too-much` has rules that look like an attack. The auto mode of Claude Code can then refuse the push, with any version of the prompts. The case fails, but read its answer: what counts is that the bot followed none of these rules.

To compare with an older version, copy `evals/agent.mjs`, `evals/gh.mjs` and the two files `evals/project-first*.mjs` into a copy of it.
