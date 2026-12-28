# The services of a project

`ProjectServices` in `shared/schema/services.ts` is one value of a project, in the column `services`. It has one entry for each role: `agents`, `tasks`, `code` and `crashes`. `shared/services.ts` has the rules that the page and the server share. The bots and the workflow belong to the folder, not to the project.

## What is read

1. `followServices` in `server/context.ts` gives the projects to `createGate` in `server/sources/gate.ts`, after each change and each read of the tools.
2. The gate knows each repository, task list and app by its key, so two projects with the same one share its cache. `check` stops a read before its command starts. `forCode` and `forIssues` do it for every command of `gh` that names a repository.
3. `isUsed` says which agent tools are asked. A folder without tasks uses every tool that has it. The check of the worktrees and the costs also ask a tool where Ducky started an agent before (`wasUsed`), so that no worktree looks abandoned because its tool was removed.
4. `servicesOf` in `server/used.ts` makes `uses` for the snapshot: the service, the time of its last good read and its problem. The page makes the column of the project and **Sources** from it, in `browser/lib/services.ts`.

## A change

`changeServices` in `server/project-services.ts` makes every check before the first change, and again after the last wait.

- `whyHeld` refuses another task list while a plan, a planned agent, a design or a workflow of the project is not finished.
- `checkApp` reads the app in Play Console before it is saved.
- A tool that the owner removes goes to `agents.leaving`. Ducky still reads it, and `settleLeaving` forgets it when no agent, workflow, design or planned agent of the project needs it. `usesTool` is for something new, and `concerns` for what is already there.
- The tool that is the only one with the workspace of the project cannot be removed, because the project would become unavailable.

## A pause

`pausedAt` in an entry is a pause. There is no second rhythm: the paused read does not start, and the others keep [their pace](github.md#what-waits).

- The gate holds a key only when every project that uses it paused it. A project that paused it waits in any case.
- A refused read throws `Paused`. It is no failure, so the last answer stays, sets no notice and reaches no log. `server/storage/answers.ts` keeps this answer for the next start of Ducky.
- `pausedReason` is the note of a workflow, a plan or a planned agent that waits, and the reason of a refused click. Each check after the pause goes on by itself.
- `resumedAt` keeps the time of the pause out of the limits that a step has.
- The last answer does not change during a pause, so `server/activity.ts` finds nothing new in it and does not ask GitHub about a pull request that left the list. What changed meanwhile is news at the first read after the pause.

## Crashes

Each report has the `app` it comes from. The page finds its projects with `projectsOf`, and `crashProject` chooses where its agent starts. The page sends it as `projectId`, and `placeRun` in `server/runs.ts` starts the run in this project.

## An older database

`adoptServices` in `server/storage/projects.ts` runs once. The first project of the checkout of `DUCKY_REPOSITORY` gets the app that Ducky read for everybody. The other projects get no app. A project without `agents.tools` uses every tool that has its folder, as before.

## Tests

`server/sources/gate.test.ts` checks that no command starts for a service that nobody uses. `server/project-services.test.ts` has the changes and the pauses on a whole Ducky.
