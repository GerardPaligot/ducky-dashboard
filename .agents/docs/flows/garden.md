# The Gardener

A Gardener reads the whole project and proposes three cleanups at most, each with a rule that prevents it from coming back. The owner decides about each one, and each accepted one has its own pull request. In the code, one read of the project is a **look**. The word `cleanup` alone, as in `server/cleanup-….ts`, already means the removal of a worktree.

| File                          | What it has                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `shared/schema/garden.ts`     | The shapes: a look, a cleanup, the answer of the agent and the requests                   |
| `shared/schema/rule-parts.ts` | What a rule and a cleanup are made of. The [lessons](lessons.md) use it too               |
| `shared/garden.ts`            | The two methods of the agents, and `asCleanupLesson`                                      |
| `server/garden.ts`            | The looks and the cleanups: look, check, change, refuse, accept, `reopen` and `leave`     |
| `server/open-work.ts`         | The open work of a project, with the files that it changes                                |
| `server/proposals.ts`         | The engine of the agent that proposes. The lessons and the [compass](compass.md) share it |
| `server/proposals-writing.ts` | The engine of the pull request that has what the owner accepted                           |
| `server/proposals-queue.ts`   | The start without a click, after enough events                                            |
| `shared/state/garden.ts`      | The words of its line and of **Needs you**                                                |

## The two parts to use again

`server/proposals.ts` and `server/proposals-queue.ts` know no Gardener, no rule and no pull request. Another feature can use them for an agent that reads something and proposes, such as #246.

- `createProposals` starts one agent for each project, gives it a key, and follows it until its answer or its end. A kind that opens no pull request uses it without `createWriting`.
- `createQueue(deps, engine, queued)` starts it after events. `queued` says what counts: `isOn`, `mayStart` (asks no service), `isEnough` (counts the events), `holds` (why it goes on waiting), `create` and `begins` (read just before the start). The queue keeps the rest: one count each hour, none while the [GitHub points](github.md#what-waits) are in reserve, the switch, the account, a free place, the hold of an update, and one more look at `isOn` after each wait. Call `forget` when the owner changes the setting, so that Ducky counts at once.

## A look

1. `POST /api/garden` with `look` starts one agent with the settings of the Gardener. Its use is `cleanup-finder`. Without a click, a look starts after the number of merges in `gardenStarts`.
2. Just before the start, `beginning` saves `commit` (`reading.latest`: the default branch, just fetched), `from` (the commit of the last look with an answer) and `pulls` (merged since then, 50 at most).
3. No look starts while another one works, while a cleanup waits for the owner, or while an accepted one has no pull request. It would hide them, because the page shows only the cleanups of the last look with an answer (`latest`).
4. Without a click, Ducky counts the merges since the last look **began**, whatever its end was. So a look that failed does not start again each hour. What was merged while it waited is in its `pulls`, so it does not count again.
5. The agent reads and answers with its key at `/api/garden/agent`, and nowhere else. It gets the commits, the refused cleanups, the titles of the accepted ones and the open work: numbers, branches and files, never a title.
6. Only an answer sets `read`. It is the latest merge that the agent read, or the earlier `read` (`readAfter`), and never the time of now. A merge from before would be lost.

## Where a look reads

The three looks (`cleanup-finder`, `lesson-finder`, `compass-finder`) have `looks` in `shared/schema/profiles.ts`. They share one worktree without a branch for each checkout and tool. `server/reading.ts` decides, `server/looks.ts` says who looks, and the table `reading_folders` in `server/storage/reading.ts` has the path.

- `latest` fetches and gives the commit. The look starts at this commit, and its prompt names it (`fillReading`). The Gardener and the principles also save it.
- `use` runs in one turn for each checkout and tool, and inside it in the turn of the path, which a removal takes too. Always take them in this order.
- It has five ends. **Move**: nobody is there and nothing can be lost, so `detachAt` moves the folder. **Share**: only looks at the same commit are there. **Apart**: somebody else is there, so this look gets a worktree of its own. **Retire**: something is in it, or a branch is checked out, so Ducky forgets the row, never touches the folder and creates another. **Silence**: a question had no answer, so nothing starts and the row stays.
- The row is saved with its branch before the tool creates the folder. A creation that was cut off is found by this branch, and adopted. For five minutes, a folder that the tool does not show yet is not missing.
- Only the server can ask for it, with `planning.reading`. `refuseRequest` accepts this only for a profile with `looks`, without `edits` and `pushes`.
- `eligibleAgents` leaves out the agent of a look, so no task goes to it in the shared folder.

## Discuss

`askProposal` in `shared/discuss.ts` writes the message about a rule, a cleanup, a line of the principles or a [lesson for a team](lessons.md#a-lesson-for-the-whole-team). The proposal is quoted as data, without the characters that a screen hides. It has no comment, ID or link. `browser/components/ToAssistant.tsx` sends it, as it sends [an idea](chat.md). It changes nothing in the proposal.

## What Ducky checks

Ducky refuses the whole answer and says each problem, as for the lessons.

- Each file of `places` is in `commit`, and each place is there once. Ducky counts the places itself.
- No text and no path has what `leakIn` finds, also not `why`, `replaces` and `enforced`.
- A title does not have the words of a refused or accepted cleanup. A refused one comes back only in `again`, with twice as many places, or `mostPlaces`. It keeps its ID and takes one of the three places.
- `enforced` is only for a text that something enforces already. It names what does it, and what it said when the agent broke the rule in a temporary copy. Ducky cannot check this proof, so the owner reads it.

The open work has the pull requests and each worktree without one, also of an accepted cleanup, of accepted rules and of a repair. An overlap is only shown. It refuses nothing. What Ducky could not read counts in `unread`: a worktree, and each pull request after the first 20.

## From Accept to the merge

- **Accept** opens the launch form with `lessons`, the ID of the cleanup, and `cleanup: true`. `asCleanupLesson` gives it as a lesson with one accepted rule, or without a rule for `enforced`. So the start, the workflow and `reopen` are those of the accepted rules.
- `cleanup` chooses the prompt, the name and the goal of the final check. The server refuses a launch where it does not fit the ID.
- **Only the owner merges**, also when the Chief of Staff merges the others. `stepsAfter` sets `byYou` for each launch with `lessons`.
- `leave` gives up an accepted cleanup that no pull request has. `reopen` shows it again.
- `change` keeps new words of the owner. The pull request shows them, so `leakIn` reads them first, and nothing changes when the titles cannot be read.

## The corrections of the owner

`corrections` in `server/choices.ts` finds what the owner wrote to change the work of a bot, and `server/corrections.ts` says who can read it. [The lessons](lessons.md#the-corrections-of-the-owner) use them.

`correctionKinds` in `shared/schema/choices.ts` has the kinds that count. **Not what I meant** does not count yet. Its words have no kind, because `repliesIn` in `server/choices.ts` leaves out an event with `about`.

## An older release

The kind `gardener`, the use `cleanup-finder`, a launch or a final check of a cleanup, and a rule that is a structure or a type raise the format of the database to 32. The tables and the start after merges do not.
