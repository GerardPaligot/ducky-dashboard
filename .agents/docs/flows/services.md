# The services of a project

`ProjectServices` in `shared/schema/services.ts` is one value of a project, in the column `services`. It has one entry for each role: `agents`, `tasks` and `code`. `shared/services.ts` has the rules that the page and the server share. [The services](../architecture.md#the-services) says how each one does its roles. The bots and the workflow belong to the folder, not to the project. A project can be [without any of them](alone.md).

## What is read

1. `followServices` in `server/context.ts` gives the projects to `createGate` in `server/sources/gate.ts`, after each change and each read of the tools.
2. The gate knows each repository and task list by its key, so two projects with the same one share its cache. `check` stops a read before its command starts. `forCode` and `forIssues` do it for every command that names a repository.
3. `isUsed` says which agent tools are asked. A folder without tasks uses every tool that has it. The costs also ask a tool where Ducky started an agent before (`wasUsed`). What starts, sends, merges or removes something asks every tool for its agents. `seenBy` then leaves out the tools that the project does not use and that did not answer, except in the cleanup of the worktrees, which removes nothing in doubt.
4. `servicesOf` in `server/used.ts` makes `uses` for the snapshot: the service, the time of its last good read and its problem. The page makes the column of the project and **Sources** from it, in `browser/lib/services.ts`.

## The Asana workspace

An account can have several workspaces, and Ducky reads one. `services/asana/workspace.ts` finds it, in this order:

1. `DUCKY_ASANA_WORKSPACE`.
2. The saved one, in `settings.json`.
3. The only one of the account. It is not saved, because the account can get another one.
4. The one that all the lists in Ducky are in. It is saved. A paused list counts only when all are paused. A list that is gone does not count. One that does not answer is a failure, and saves nothing.

Otherwise the search is refused, and the form asks the owner through `/api/task-places`. The choice is refused while a list uses the workspace. `places` in `lists` of a service gives this line its label, so another service can have it too.

## How Asana is asked

`services/ways.ts` has the way of each service now: the public command, a launcher of the owner with its skill, or unknown. The server and the page each have their own copy. The snapshot gives it to the page without the path of the launcher.

1. `server/ways.ts` reads `services.asana.launcher` in `settings.json` at the start. Absent means that nobody decided. It then saves the launcher of the skill `asana-cli` when the database existed before, and `null`, the public command, when it did not. The owner can remove `settings.json`, so `isFromBefore` leaves the empty file `<database>.new-ways` beside a database that this version made, and the first choice comes back. It does not look whether the launcher is there, because a problem of today must not become a choice.
2. Settings that cannot be read give unknown. No command starts, nothing is saved, the prompts say not to read Asana, and each command and overview tries again.
3. `server/sources/commands.ts` sends each command to the service that has its own `command`. `services/asana/command.ts` starts the launcher, or `asana-cli` with the variables of `server/sources/variables.ts`. One never replaces the other, also after a failure.
4. After a failed sign-in, the public command runs once more, only if the shell gives other variables.

The prompts of `services/asana/index.ts` follow the way. With a skill, their text must stay the same, because agents and stored launches have it.

## A list of the owner

[Two commands of the owner](own-lists.md) can give the tasks. Then `source` has only the ID of the list, and its commands are in their own table. Only the page on the computer of Ducky can choose such a list, also for a project that has another one.

## A change

`changeServices` in `server/project-services.ts` makes every check before the first change, and again after the last wait.

- `whyHeld` refuses another task list, or another place for the code, while a plan, a planned agent, a design or a workflow of the project still needs the old one. What the owner wrote does not need the task list, and work that stays on this Mac does not need the code service. A change of the code asks this for every project of the folder.
- A tool that the owner removes goes to `agents.leaving`. Ducky still reads it, and `settleLeaving` forgets it when no agent, workflow, design or planned agent of the project needs it. For a silent tool, what it listed last decides. `usesTool` is for something new, and `concerns` for what is already there.
- One of the tools that stay, if any stays, must have the workspace of the project, or the project would become unavailable. `openMain` opens a main checkout there. A worktree cannot move, so the change is refused.

## A pause

`pausedAt` in an entry is a pause. There is no second rhythm: the paused read does not start, and the others keep [their pace](github.md#what-waits).

- The gate holds a key only when every project that uses it paused it. A project that paused it waits in any case. The page sends its project with a merge for this reason.
- `readAsana` in `services/asana/server.ts` also refuses a task that only paused lists have. What a paused list does not hold, such as the task of an agent or a task that blocks another one, keeps its last answer.
- A refused read throws `Paused`. It is no failure, so the last answer stays, sets no notice and reaches no log. `server/storage/answers.ts` keeps this answer in the table `pausedAnswers` for the next start of Ducky, also in the daily copies of the database. `restoreAnswers` checks its shape, and one that does not fit is read again after the pause.
- `pausedReason` is the note of a workflow, a plan, a planned agent or a design that waits, and the reason of a refused click. Each check after the pause goes on by itself.
- A launch with a task reads it, so a workflow waits at its next bot while **Tasks** is paused. A message to the author has no task and goes on. Only a pause of the code stops the whole workflow (`isPaused` in `server/workflows.ts`).
- An agent at work can still send its review to Ducky. The titles that no text may have then come from the last list (`server/titles.ts`). If Ducky never read that list, the agent has to send the same again.
- `resumedAt` keeps the time of the pause out of the limits that a step has, and out of the 14 days of a workflow or a plan.
- The last answer does not change during a pause, so `server/activity.ts` finds nothing new in it and does not ask about a pull request that left the list. What changed meanwhile is news at the first read after the pause.

## An older database

The column can have a fourth entry, `crashes`, with the ID of an app. An older version of Ducky read its reports. Nothing reads this entry now, and `rebind` in `server/storage/projects.ts` keeps it in each change, so that the older version finds it after a return. A project without `agents.tools` uses every tool that has its folder.

## Tests

`server/sources/gate.test.ts` checks that no command starts for a service that nobody uses. `server/project-services.test.ts` has the changes and the pauses on a whole Ducky.
