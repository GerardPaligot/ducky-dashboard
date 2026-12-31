# A project without a service

Agents, tasks and code are optional. Only a Git folder is needed. The guide has [an example](../../../docs/guide.md#use-a-project-without-github).

## What takes the place of a service

`services/none/` has both halves of a service, and answers for a role that the owner left out. It is not in the list of `services/index.ts`, so no page offers it and no sentence names it. Only `tasksOf`, `tasksIn` and `codeOf` find it, by the form of an ID:

- **No code.** The repository of the project is `folder:` and the path of its main checkout. Never show this text: `homeOf` gives the path. Its reads give no pull request and start no command.
- **No list.** The task source is `{ tracker: "written", id: <checkout> }`, and the ID of a task is `work:` and a UUID.
- **No agent tool.** `services.agents.tools` is empty, and nothing else changes.

Ask `hasCode` and `hasList` in `shared/tasks.ts`, and `hasAgents` in `shared/services.ts`. Never compare the text of an ID. `agentsOff` is the one reason for everything that starts an agent, on the page and on the server. `Reason` in `browser/components/ui.tsx` adds the button **Open Services** to it.

GitHub Issues is the list of a repository, so `whyMisplaced` in `server/project-services.ts` refuses it without code. **Code** is one choice for a whole checkout: `changeServices` changes its other projects too.

## The work that the owner writes

- `POST /api/written` saves a title and a text in the table `writtenWorks`, just before the launch or the plan that uses them. The page chooses the ID, so a repeated request adds nothing. With `idea: true`, a project with a task list accepts the text too, because it is an idea to evaluate. Without it, such a project refuses the text.
- `toTask` in `shared/written.ts` makes a task of it. Everything after this is the same as for another task: the launch, the workflow, the panel.
- No agent can read this text anywhere else, so `readTask` and its neighbours in `shared/tasks.ts` quote it in the prompt of each agent. It does not change once an agent or a plan has it.
- A run outside a project is refused, because its prompt cannot quote it (`startsInProject`).
- `doneAt` ends it. The merge of the pull request of its run, the end of its run on this Mac or `POST /api/written/done` sets it.
- A plan of the Chief of Staff needs tasks: `noPlans`.

## The end on this Mac

`next.local.stays` is set when a run starts in a project without code. Like the rest of `next`, it is the choice of this task: a service that comes later changes only the next runs. Ask `run.local.stays`, never the project. The steps are those of a [review in Ducky](reviews.md), without `open`.

1. **The start.** `branchHere` in `server/orchestrators/index.ts` finds the default branch on this Mac and on its origin. Git cannot always tell its name: without `origin/HEAD`, `main` or `master`, it is the branch in use when **Code** became None. `services.code.base` keeps it, so a branch that the owner only tries later never counts. It also stays after a change to GitHub, because a first push does not set `origin/HEAD`. A new worktree starts from the one of this Mac if it has all of the other one, or if the two have no commit in common. Otherwise it starts from origin.
2. **The end.** `toEnd` in `server/local.ts` gives `ready` only for a clean worktree. `noteEnd` in `server/workflows-here.ts` keeps the branch, the last commit and the files in `run.local.end`, so that the page needs no Git.
3. **The merge.** Each minute, `lookingHere` reads each folder once and asks Git if a default branch contains the last commit. The run is then `done` by `branch`. Ducky does not fetch for this. Git cannot recognise a squash, so the owner sends `{ type: "done" }`, which is `done` by `you`.
4. **The worktree.** `countHere` counts the commits that no default branch has. They are work that a removal would lose (`checkRepository` in `server/cleanup-list.ts`).

There is no CI. The message `commit` asks the author to run the checks of the project, and the page says **No CI**.

`POST /api/workflows/folder` shows the worktree in the Finder. It takes the ID of a run, never a path, and works only on this Mac. On Linux, `openFolder` is absent, so the route answers 409. The page has **Copy the path** there, because the overview has `cannotShow.folder`.

## An older release

The first project without a service, the first text and the first run of this kind raise the format of the database (`onThisMac`), because an older Ducky cannot read them.

## Tests

- `server/alone.test.ts` follows the work from its text to **Done**. `aloneWorld` in `server/alone.fixture.ts` records each command, and the tests check that there is none.
- `server/without.test.ts` has what each missing service changes, and a service that comes or leaves during the work.
- `proofs/alone.mjs` follows it on the page. The demo has the project `clock`, in `browser/demo/data/alone.ts`.
