# The proof of each success criterion

Before a merge, the owner sees which success criteria are proven, by whom and for which commit. `shared/schema/proofs.ts` has the shapes. `shared/proofs.ts` is pure, and the only place that makes the list, counts it and says what is wrong with it.

1. A bot sends its criteria in its [report](workflows.md#the-reports), each with its state and at most one proof. `reportRules` in `shared/reports.ts` gives it the lines that the list already has, each one quoted, because agents wrote them. It copies the words of a line that it proves.
2. `toReport` in `server/reports.ts` stores the report with `told`: for each criterion the number of the bot, the line of the list, the state, and if it has a proof. `linesFor` finds the line. The same words are the same line, whatever the number. Other words are a new line, because two bots can count the points of a task in different ways. One line too many is easy to remove. A proof on the wrong line is not. The list is read and the report is stored without an `await` in between.
3. `proofRows` makes the list from the reports and the last list of a final check, in the order of their time. The later list replaces everything before it. A state without a proof is **Not checked**, and takes the place only of a line without a proof, or of one that worked at another commit. A bot that did not check a line leaves it as it does not work. For the same commit, the author never replaces another bot, and **Works** never replaces **Does not work**.
4. A final check gets the list with `describeProof` of `server/proofs.ts`: every proof of each line, with the words of its bot. It sends the list back in `proof` of its answer, and `saveList` writes it in `checkProofs` before the answer. A row uses a proof with `from` (the report) and `of` (the number in that report), so the proof can come from another line. A line that Ducky had keeps its words. `sameAs` removes a line that repeats another, and its words then lead there.
5. `showRun` gives the page only the numbers and the commit of the last list. `GET /api/workflows/:id/findings` has the reports and the list, and the page calls `proofRows` too, so the line, the card and the confirmation agree.
6. After 90 days `forget` removes the texts. `told`, the states and the numbers stay, so the counts do not change.

Work without a task has `fixedCriteria` of `shared/final.ts`. Its number is the line, and no line can be added or removed.

## What Ducky refuses

- `problemsOfProof` checks the form of a report, such as a time that is not in its range. A criterion without a proof is taken, because an older prompt sends none.
- `problemsOfList` checks the list in an answer: a missing line, a proof that says the opposite, a check of CI that did not pass, or an older commit without a reason. A line with a failing proof about the commit of the check stays **Does not work**, unless the row takes a proof of a bot about the same commit. `whyNoMerge` holds back only the answer "Merge". The answer of the [conversation](talks.md) goes through both. Without a list of its own, `whyNoMergeNow` reads the current one, once it has a proof or a final check gave a list.
- A missing proof never stops the work. The check can ask for it while `canAsk` is there. After that, a reason in `why` is enough.
- No list holds back the button of the owner.

## Known limits

- Ducky checks if a proof is complete, not if it is true.
- Bots that start together cannot see the lines of each other, so a criterion can have two lines until the final check.
- A list has `mostLines` lines at most, because an answer needs a row for each one. Ducky refuses a report that would add more, and gives the lines that are there.

`node evals/final-check.mjs` tries the prompt with a real agent. See [Quality](../quality.md).
