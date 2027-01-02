# A task list with two commands of the owner

The owner gives one command that prints their tasks, and maybe one that marks a task as done. `services/mylist/` is the service of such a list. Outside of its folder, the code asks `tasksIn(source).commands`.

## The commands

1. `taskCommands` and `taskLists` in `server/storage/task-commands.ts` have the commands and what they last printed. `revision` goes up with each change. Without `confirmedAt`, nothing runs.
2. Only the computer of Ducky shows, tries or saves them, on its page or with `ducky list` of the owner (`server/actions/setup-lists.ts` and `GET /api/setup/lists`). The code of the command stands for the tick of the form, because it shows every line first. `onlyHere` in `server/routes/task-commands.ts`, and `onlyHere` in `server/project-services.ts` for a project that gets such a list, refuse the rest. A paired device and the key of an agent are refused. No snapshot and no log has a command.
3. `namesFileOf` in `server/task-commands.ts` refuses a command that names a file of a project or of its worktrees, because an agent can change it. It resolves each word from the home folder and from each folder that the command names before, follows links, and looks again before each run. It reads the text of the command only, so it cannot see what a program opens later.
4. `runOwned` in `server/sources/owner-command.ts` runs the command with `/bin/sh` under `scripts/guard.mjs`, in the home folder, with a short list of variables. It ends after 20 seconds with all that it started. `$1` is the ID of the task as an argument, which no shell reads as code.
5. A failure is `failed` when the command said so, and `unknown` when nobody knows how much it did. The reason is its last line on stderr, without the values of the environment.

## A read

- `services/mylist/lines.ts` checks each line. A wrong one is skipped with its number, and the rest counts. With no good line, the read fails and the last list stays. While a line is skipped, a task that is not in the list is not gone, because it can be on that line.
- `services/mylist/kept.ts` runs the command every 5 minutes at most, whoever asks and whatever it gave. The start is saved first, so a restart does not run it again. Only a click on the computer of Ducky (`clickedHereAt` in `server/sources/pace.ts`) runs it sooner. A page gets the last list at once.
- A task that leaves the list is not done. It stays in `past`, so that its agent still gets its messages.
- The rows of `taskEnds` say which tasks were closed since the last good list (`closedSince`), also after a restart. The list never keeps it itself.
- A line without `blockedBy` gives a task without `relations`. It is not **Ready**, and `unknownBlocks` in `shared/tasks.ts` says why.
- With "Other people too", each task counts as [from outside](outside.md). Otherwise the prompt gets the text of the task at its end (`givenPrompt`), because no agent can read the list.

## Mark as done

An end is one row of `taskEnds`, for one task whose work is over. `noteEnd` in `server/task-ends-note.ts` is the only code that adds one, and adds nothing for another service. Its three callers are the end of a workflow (`endTask`), a completed result (`complete`), and the button of the owner. The text, the title and the branch of a pull request never add one.

1. `wanted` waits while other work is on the task, while the list or the planned starts are paused, or while the list cannot be read.
2. The list says first if the task is done or gone. Then nothing runs.
3. `running` is saved before the command starts, with one more in `tries`. The change needs the old state and the old `tries`, so two calls start one command.
4. The end is `done`, `failed` or `unknown`. A `running` one that Ducky finds at its start becomes `unknown`.
5. Ducky never repeats a command alone. `failed`, `unknown` and `yours` (a list without the second command) wait for the owner in [Needs you](needs.md). They only end alone when the list says that the task is done or gone.

`server/task-ends.ts` looks each minute with its own timer. The ends that wait share one answer of the agent tools in each pass, and one that starts asks again. After a return to an older database, `holdOwn` in `server/storage/starts-own.ts` removes `confirmedAt`, and each end that is `wanted` or `running` becomes `unknown`. When the replaced database can be read, commands that are the same there keep their confirmation, and its ends replace those of the copy, so they can run at once.

## What the agents read

The tasks of such a list are private, and the checks of titles, IDs and links know every one. A text names the list only for a task from one, or for a project that `withOwnLists` in `shared/tasks.ts` marks: it, or another project of its repository or folder, has such a list. Every other text stays as it was. `shared/own-lists.test.ts` and `server/own-lists.test.ts` have both cases and the longest prompts.

## Tests

`services/mylist/*.test.ts` has the lines, the pace and the examples of the guide. `server/sources/owner-command.test.ts` starts real processes. `server/task-commands.test.ts` has the refusals, `server/task-ends.test.ts` the ends, and `proofs/own-list.mjs` the page. Use invented commands in a temporary folder, without the network and without Git.
