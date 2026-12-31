# The screen of a task

A task, a workflow, a design and a [result](completions.md) have one screen, wherever they open. `shared/state/stage.ts` and [its parts](../architecture.md#the-parts-of-the-long-features) decide everything that it says, without React, except the [time of a step](results.md#how-long-a-step-takes). That one comes from `shared/state/step-time.ts`, and `timed` in `TaskCard.tsx` has the cards that show it. The components only show it. The service runs the same rules for [`GET /api/work`](state.md), so a rule never goes in a component.

1. `subjectOf` gathers what is known about one piece of work: its task, workflow, design, agents, pull requests, plans and launches without an agent. `task` is absent when no list has it.
2. `stageOf` gives the path, the subject of the card (`Now`), its words, what else needs the owner, and the lines.
   - What needs the owner comes from `queue` in `shared/state/work.ts`, in its order, so the card and the [lists](needs.md) agree. `restOf` chooses the card only when nothing needs the owner. `dismissedOf` adds a workflow that no list names any more, but that the owner can still answer.
   - The labels are those of the lists, such as `runLabel` and `designLabel`. Never write another one for the same state.
   - `stepOf` says what became of a step of a workflow. The path and the number of steps that are done read it. `stepNow` in `shared/state/run-step.ts` adds what its agents say, and `stepLabel` there says it in words, for the list of the steps and the [service](state.md).
   - `fixingOf` in `shared/state/fixing.ts` says how the corrections of a review in Ducky go: the message waits, its agent works, or it ended without an answer. The card and the list of the steps both read it.
   - `silenceOf` says that the tool of the work does not answer, so the card can be old.
   - `resultPath` is the path of a task without a pull request: its work, its final check and its end. `ideaPath` is the one of an idea that a bot evaluates, and has no check. `onlyEvaluate` finds it from the launches, also before the answer.
   - `order` has the order of the lines for each part of the path.
   - The [conversation of the task](talks.md) is `talk`, and its agent is `talker`, never one of `agents`. It is the first row of the line `agents`, from `conversationOf` in `shared/state/talks.ts`, and `agentsLine` names it only while it works or when it is alone. A permission that it waits for is also a card. What the owner asked for there is in `DecisionsLine`.
3. `TaskScreen` in `browser/components/` shows the path, `TaskCard`, the [goal](completions.md#the-goal-of-a-bot) of the bot and one `TaskLine` for each line. `Line` is the closed or open line itself, and a workflow uses it too. `TaskDetails` in `panels/Details.tsx` uses it for a task, a workflow, a design and a result. `locate` in `browser/lib/snapshots.ts` shows the result of a task that is completed while its panel is open, because no list has that task any more. `panels/TaskPanel.tsx` shows the task that the address names with it. `RunCard` has the card of a workflow at each of its states, and `ResultCard` the one of a result. `Evaluation.tsx` has the answer about an idea, for this card and for the history. **Start the work** gives `projectId` to the form, so it is always in the project of the evaluation, where the teammate gets the answer.
4. `TaskScreen` also holds what a refresh must not take away:
   - The open lines. `settle` keeps their order while one is open or has the focus, because a node that moves loses the focus.
   - The card, as it was when the owner started to write. `versionOf` says if there is something else to read now.
   - The [texts that were not sent](workflows.md#the-final-check), in `browser/lib/drafts.ts`.
5. `kept` of `useDucky` remembers the open lines and the focus while a dialog takes the place of the screen. The types are in `browser/lib/screen.ts`.

## A new card

1. Add its kind to `Now`. Then the types ask for its words in `wordsOf` and for its component in `cards` of `TaskCard.tsx`.
2. If it needs the owner, add the item to `queue`, its case to `cardsOf`, and its name to `nameOf` in `TaskCard.tsx`. The types do not ask for the name, and without one the card calls it "Its workflow". If not, give it its place in `restOf`.
3. Add its key to `idOf`, or two cards of this kind count as one. If it has a place in the path, add it to `placeOfNeed` and `plainPath`.
4. Give it one `primary` button at most, and two others. What the owner needs less often is a button in `More`, in the same file. A button that is off has its reason in text.
5. If it is about work that goes on or waits, add its kind to `timed` in `TaskCard.tsx`. The types do not ask for this one.

A new state of a workflow is not a new kind. It goes in `RunCard`.

## A new line

1. Add its name to `lineIds` in `shared/state/stage-line.ts`. This is also its name in the address, `#projects/<id>/tasks/<task>/<line>`.
2. Give it a file, `shared/state/stage-line-<line>.ts`, and add its result to `said` in `linesOf`. Return nothing when it has nothing to say.
3. Add it to each part of `order`. The types do not ask for this one, and a line that is not there never shows.
4. Add its title and its content to `lines` in `TaskLines.tsx`. The content mounts when the owner first opens the line, so a request for it belongs there.
5. Each line makes the screen higher. Before a line is open, no task of the demo can be higher than 965 pixels on a computer and 1200 on a phone. `highest` in `proofs/stages.mjs` has these limits, and `npm run proof -- stages` checks them.

`open(entry, line)` of `useDucky` opens a task at a line. More history of a decision is not a new line. It goes in `DecisionsLine`, and in the result of `decisionsLine` in `shared/state/stage-line-decisions.ts`. Both show what the workflow and the result of the task have, so another source needs a field in `Subject`.
