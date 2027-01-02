# Architecture

```
page (browser/) ── /api/page/<name> ──▶ dashboard (command/dashboard/) ─┐
                                        port 4179, and a socket         ├─ command/service.ts ─▶ service (server/) ──▶ paseo, orca, git
terminal, script, agent ──────────────▶ ducky (command/) ───────────────┘  two sockets          (services/)       ──▶ asana-cli, gh
                                                                                                                  ──▶ ~/.ducky/projects.sqlite
```

The code of the command is the only way to the service, so everything that the page can do has a command or a written reason. The page asks for the overview every 15 seconds.

## A new feature

A feature has its own file in each folder that it needs. A list gets one line, in alphabetical order, so that two features rarely change the same place. When two new names stand next to each other, Git reports a conflict. Keep both lines.

| Part                         | Its own file                                                                                                                                                                     | Its line                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Shape of its data            | `shared/schema/<topic>.ts`                                                                                                                                                       | Only for a field of the snapshot, in `shared/schema/snapshot.ts`                             |
| Routes                       | `server/routes/<feature>.ts`                                                                                                                                                     | `server/routes/index.ts`                                                                     |
| Work on the server           | `server/<feature>.ts`                                                                                                                                                            |                                                                                              |
| Read from a service          | `services/<service>/<topic>.ts`                                                                                                                                                  | Its role in `server/sources/roles.ts`, and `createSources`                                   |
| Table                        | `server/storage/<topic>.ts`                                                                                                                                                      | `server/storage/index.ts`                                                                    |
| Page                         | `browser/pages/<Name>.tsx`, with a `View`                                                                                                                                        | `browser/pages/index.ts`, in the order of the menu                                           |
| Dialog                       | `browser/panels/<Name>.tsx`, with a `Popup`: its form, which calls `act`. Only one that stays open owns its request                                                              | `browser/panels/index.ts`                                                                    |
| Card or line of a task       | A component in `browser/components/`, and its words in `shared/state/stage-words.ts` for a card, or `shared/state/stage-line-<line>.ts` for a line                               | See [the screen of a task](flows/task-screen.md)                                             |
| Command of the terminal      | Always, for a read and for a change. One entry in `command/commands.ts`, or a row in `command/show.ts` for a read that no other command has. See [the command](flows/command.md) |                                                                                              |
| Change with the command      | Its action in `server/actions/<part>.ts`. See [the codes](flows/confirmations.md)                                                                                                | `server/actions/index.ts`                                                                    |
| Setting of the owner         | One entry in `server/setup/settings-<group>.ts`, which the command and the setup file read. See [the setup](flows/setup.md)                                                      |                                                                                              |
| Style                        | `browser/styles/<topic>.css`                                                                                                                                                     | `browser/styles/index.css`                                                                   |
| What the page asks           | Its name and its parameters in `shared/page-calls.ts`. No address is in `browser/`                                                                                               | `command/dashboard/addresses.ts`: the address, with its command, or why only the page has it |
| Answers of the demo          | `browser/demo/routes/<feature>.ts`, for the same names, and `browser/demo/data/<topic>.ts`                                                                                       | `browser/demo/routes/index.ts`                                                               |
| Tests                        | `<name>.test.ts` beside the code                                                                                                                                                 |                                                                                              |
| Proof                        | `proofs/<topic>.mjs`                                                                                                                                                             |                                                                                              |
| How it works, if not obvious | `flows/<feature>.md` in this folder                                                                                                                                              |                                                                                              |

- `server/access.ts` checks each request before its route runs. A route that says nothing about `access` gets the strict rules: this Mac or a paired device. The dashboard checks the page token of a change before. The agent that [leads a project](flows/roadmaps.md), the one of a [final check](flows/workflows.md#the-final-check), the one that [chooses the reviewers](flows/workflows.md#who-chooses-the-reviewers), the one that [looks at a blocked agent](flows/unblock.md), the one that [reads a design](flows/designs.md#without-a-click), the one that [learns from the reviews](flows/lessons.md), the [Gardener](flows/garden.md), the one that says [which bots start](flows/own-bots.md), those of the [principles and goals](flows/compass.md), the [conversation of a task](flows/talks.md), the agent of a [task without a pull request](flows/completions.md), the two that [prepare a split](flows/splits.md), those of a [review in Ducky](flows/reviews.md), those of a [test on known bugs](flows/bug-tests.md), the bot that [names its branch](flows/publish.md#the-name-of-the-branch) with `POST /api/branch` and each bot that sends a [report](flows/workflows.md#the-reports) have a key for their own routes. `server/access.test.ts` tries every route of the list.
- A rule about what needs the owner or about the state of a task goes in `shared/state/`, never in a component. The page and the [answers about the work](flows/state.md) both run it, and nothing there takes from `browser/`, `server/` or React. `browser/rules.test.ts` refuses a rule in the page. When a component really has to use one of its names, add the file to the list there, with the reason. The test also counts how often each file looks at a state. When one more only chooses a text, a button or a field, correct its number.
- `browser/lib/connection.ts` makes every request of the page, by its name: `read` for data, `send` for a change. Each one says which page asks with `X-Ducky-Page`, and the dashboard refuses a page that an update replaced, before it passes anything. In the demo, `browser/demo/server.ts` answers instead of the server, so a page or a dialog does not need to know.
- `browser/App.tsx` holds the layout, the navigation and the dialog on screen. `useDucky` in `browser/lib/ducky.ts` gives them to the pages and dialogs. The address alone holds the tab of a project, the task over it and the line to open there, and `projectRoute` in `browser/lib/navigation.ts` reads it. Do not keep a copy in a component.
- Import from the file that defines something. No other file exports it again.

## The parts of the long features

A code file has at most 800 lines. `npm run lengths` [refuses a longer one](quality.md#the-length-of-a-file). When a feature needs more, each subject gets a file named `<feature>-<subject>.ts`, so that a change opens only the files of its subject. The file with the name of the feature alone puts its parts together, if there is one.

| `shared/workflows-…` | What it has                                                     |
| -------------------- | --------------------------------------------------------------- |
| `bots.ts`            | Which bot does each step, and what starts it                    |
| `steps.ts`           | The approved steps, their prompts and what comes after them     |
| `runs.ts`            | What the page shows of a workflow, and what can be done with it |
| `conflicts.ts`       | Who handles the conflicts of a pull request                     |
| `deciders.ts`        | Who merges, answers and approves                                |
| `words.ts`           | The names and the sentences about a step or a workflow          |

| `server/workflows….ts` | What it has                                                              |
| ---------------------- | ------------------------------------------------------------------------ |
| `workflows.ts`         | `advance`, and what the page asks for                                    |
| `-check.ts`            | The check of each minute, and the one of a single work after a signal    |
| `-types.ts`            | The facts, the decisions and `Round`, which is one check of one workflow |
| `-states.ts`           | Small pieces that several steps use                                      |
| `-decide.ts`           | `decide`, which asks each step in its order                              |
| `-facts.ts`            | `readFacts`, everything that one check has to know                       |
| `-agents.ts`           | What an agent does now                                                   |
| `-starts.ts`           | Every start of an agent and every message, with the limits               |
| `-pulls.ts`            | The steps of the code and of its pull request                            |
| `-here.ts`             | The work that is only on this Mac                                        |
| `-reviews.ts`          | The reviewers                                                            |
| `-choice.ts`           | Which reviewers the rules and the Chief of Staff leave out               |
| `-findings.ts`         | The fix of the findings                                                  |
| `-conflicts.ts`        | The fix of the conflicts                                                 |
| `-final.ts`            | The final check and its merge                                            |
| `-waits.ts`            | The limits of the waits after the first steps                            |
| `-questions.ts`        | The questions of the agents                                              |
| `-watch.ts`            | The workflows that ended, or that are ready                              |

| `server/launch….ts` | What it has                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `launch.ts`         | `launch`, with the calls below in their order. The first refusal is the one that the page shows |
| `-planning.ts`      | What the caller decides, and what stays the same during one launch                              |
| `-request.ts`       | What the launch is, and the refusals that need no project                                       |
| `-steps.ts`         | The next steps of its workflow                                                                  |
| `-subject.ts`       | The task, the pull request or the work that it is about                                         |
| `-prompt.ts`        | The approved prompt, compared with the one of now                                               |
| `-again.ts`         | What is checked again just before the start                                                     |
| `-start.ts`         | The start of the agent, or the message                                                          |
| `-context.ts`       | The task and the pull requests for the form                                                     |
| `-accounts.ts`      | The account and the model                                                                       |
| `-agents.ts`        | The agents that can get a message, and their names                                              |

| `server/roadmaps….ts` | What it has                                                               |
| --------------------- | ------------------------------------------------------------------------- |
| `roadmaps.ts`         | The plans of the leads, as the page and the check of each minute use them |
| `-shape.ts`           | Whether a plan can work                                                   |
| `-prompts.ts`         | Every prompt that a step can send                                         |
| `-prepare.ts`         | The launch of each step, before the approval and again before its start   |
| `-follow.ts`          | An approved plan, step by step                                            |
| `-decide.ts`          | What a step that started becomes                                          |
| `-answers.ts`         | What the lead proposes, and what the owner answers                        |
| `-target.ts`          | Which plan a proposal is for                                              |
| `-between.ts`         | The waits and the conflicts between the plans of a project                |
| `-files.ts`           | Which running work changed the files that a step may change               |

| `server/splits….ts` | What it has                                                   |
| ------------------- | ------------------------------------------------------------- |
| `splits.ts`         | The splits, as the page and the check of each minute use them |
| `-start.ts`         | The click that refines a task first                           |
| `-prepare.ts`       | The launch and the text of each part                          |
| `-answers.ts`       | What the two agents read and send                             |
| `-change.ts`        | What each click makes of the parts                            |
| `-follow.ts`        | What became of a part that started                            |
| `-end.ts`           | The end of the whole task                                     |

`server/walks.ts` lets the planner read a plan of a lead and a split in the same way.

| `server/completions….ts` | What it has                                             |
| ------------------------ | ------------------------------------------------------- |
| `completions.ts`         | The end of a task without a pull request, and its check |
| `-shown.ts`              | What the pages get of it                                |
| `-yours.ts`              | Why the owner completes the task, and not Ducky         |
| `-busy.ts`               | What else is on the task, so that it stays open         |
| `-end.ts`                | How a launch ended, for what waits for its end          |

`server/ideas.ts` has what only the [evaluation of an idea](flows/completions.md#the-evaluation-of-an-idea) adds to it.

| `server/cleanup-…` | What it has                                |
| ------------------ | ------------------------------------------ |
| `git.ts`           | What Git and the folders say of a worktree |
| `groups.ts`        | The group of a worktree, and why           |
| `list.ts`          | The list of the page                       |
| `remove.ts`        | The removal, and what the owner keeps      |

| `server/sources/sources….ts` | What it has                                            |
| ---------------------------- | ------------------------------------------------------ |
| `sources.ts`                 | `createSources`, the reads that the rest of Ducky uses |
| `-reads.ts`                  | The services, their limits, and how a failure is shown |
| `-tasks.ts`                  | The tasks and what they link to                        |
| `-overview.ts`               | The read of all the projects                           |
| `-projects.ts`               | The read of one project                                |

| `shared/state/stage….ts` | What it has                                          |
| ------------------------ | ---------------------------------------------------- |
| `stage.ts`               | `stageOf`, everything that the screen of a task says |
| `-subject.ts`            | What is known about one piece of work                |
| `-now.ts`                | The card, and what else needs the owner              |
| `-words.ts`              | The words of the card                                |
| `-path.ts`               | The path                                             |
| `-lines.ts`              | Which lines show, and their order                    |
| `-line.ts`               | What a line is                                       |
| `-line-<line>.ts`        | The words of one line, such as `-line-agents.ts`     |

## The services

Ducky uses a service for a role. The three roles are **agents**, **tasks** and **code**. The rest of Ducky asks the role and never knows which service answers.

| Folder            | Agents | Tasks | Code |
| ----------------- | ------ | ----- | ---- |
| `services/asana`  |        | Yes   |      |
| `services/github` |        | Yes   | Yes  |
| `services/paseo`  | Yes    |       |      |
| `services/orca`   | Yes    |       |      |
| `services/mylist` |        | Yes   |      |

- The folder of a service has everything about it: its commands, addresses, IDs, labels, reasons of a failure, limits and sentences in the prompts.
- `services/<folder>/index.ts` is the half for the page and the server. It has only words, IDs and addresses. `services/contract.ts` has its contract. Use only `import type` in both for the files of Ducky. The only other imports are `zod` and `services/ways.ts`, which says how Ducky runs the command of a service.
- `services/<folder>/server.ts` is the half that runs commands. `server/sources/roles.ts` has its contract, except for the agents, where it is `Orchestrator` in `server/orchestrators/index.ts`. The page never loads this half.
- `services/index.ts` is the only list. Its functions find the service: `tasksOf` and `codeOf` by the form of an ID, `tasksIn` by the list of a project, `toolOf` by an agent tool.
- `services/none/` answers for a role that [a project does not have](flows/alone.md). It is not in this list, because it is no service.
- A **tool** is what an agent runs in, such as Claude or Codex, and its ID is a `provider`. Paseo and Orca say which ones they have, so [the code has no list of them](flows/launch.md#the-tool).
- What only some services can do is an optional part of the contract, such as `completes`, `commands` or `stop`. The page asks if the part is there. It never compares a name.
- `services/names.test.ts` fails when a file of `browser/`, `server/` or `shared/` names a service, reads its addresses, starts its command or compares its ID. The tests, their data and the demo are free to. The list `allowed` in this test says which other files may, and why.

### To add a service

1. Make its folder with `index.ts` and `server.ts`. Give an entry only to the roles that it does. `services/sample/` is a small example with tasks and code.
2. Put its name in front of its IDs, as in `name:123`, so that `owns` can tell. Asana and GitHub keep their older forms, because they are stored.
3. Add its line to `services/index.ts`. The page shows the services in this order.
4. Add `cases.fixture.ts` to its folder, with false commands. `services/roles.test.ts` then tests its roles. Add its names to `services/names.test.ts`.
5. If it has a logo, add it to `browser/components/ToolLogo.tsx` or `TrackerLogo.tsx`, and its name to the entry of that file in `allowed` of `services/names.test.ts`. Without one, the page shows its first letter.

## A refresh

Three refreshes read, each on its own: the **work** (the tasks at work, `server/at-work.ts`), the open **project**, and one request for the reviews (`server/review-requests.ts`). `server/views.ts` owns the first two, and `server/known.ts` answers `/api/known` without a read. Each read has a reason that `server/refreshes.ts` lists. A feature that reads by itself chooses the work or the project refresh. The only exception is the request for reviews. A decision reads its project with `readProject` in `server/project-read.ts`.

1. `server/access.ts` checks the caller, and `server/snapshots.ts` builds the answer. `server/orchestrators/index.ts` gives it the projects, workspaces and agents of the role agents, and merges the tools by checkout path. A page reads `view()`, where the last known answer replaces a missing one.
2. `server/sources/sources.ts` asks the other roles for tasks and pull requests. Each service keeps its own caches. It reads only [what the projects use](flows/services.md).
3. `server/connections.ts` links agents to tasks and pull requests.
4. `snapshot` in `shared/schema/snapshot.ts` validates the result. The page parses it with the same schema.
5. `queue` in `shared/state/work.ts` decides [what needs the owner](flows/needs.md).

Every page, phone and minute check shares these refreshes:

- `server/refresh.ts` keeps the last result and answers a page with it at once. A new refresh starts 14 seconds after the last one, while a page asks. The result says its age in `refresh`.
- A change says what it touches, also when it fails (`server/touched.ts`, and `touches` of a route). A page then gets those projects read again and the rest as it was, and a full refresh starts just after. `recent()` and `recentShown()`, which decide things, only give a full refresh. `GET /api/snapshot?now` waits for one too.
- A page waits at most 3 seconds for one source, then shows its last answer. The first full refresh after a start waits for every source.
- Each task and pull request says when it was read and changed. The server (`server/latest.ts`) and the page (`browser/lib/replace.ts`) keep the newest state with the rule of `shared/latest.ts`, so an older list never takes its place.
- A page gets the small form of the result (`forOverview` in `shared/history.ts`), and reads the rest of what the owner opens from `GET /api/history`. The server keeps the whole result. Paths that repeat are sent once, as is the other name of a branch without a pull request, and `withPaths` gives them back to the page.
- A page lays the [clicks of the owner](flows/clicks.md) over each answer until one that is newer than the action. The header `X-Ducky-Changed` of a change says when it ended.
- The answer about the work, the pages of the projects, and the last task list and main branch of each project are kept in `server/storage/pages.ts`. After a restart, a page gets one at once, marked as `checking`. Until the first full refresh ends, `send` in `browser/lib/connection.ts` refuses what it posts, but for pairing, the removal of a device, notifications and updates. The server does not refuse it. A page is not kept over one that has a list of pull requests or tasks that it lacks, while a source of it fails.
- `server/refresh-log.ts` writes one line when full refreshes take more than 5 seconds, and one when they are fast again.
- `server/sources/cache.ts` keeps each list. A page passes `late` and gets the last good answer while the new one is read. No new one is read while `rest` says that the last one is [still enough](flows/github.md#what-waits). A change passes nothing and gets an answer that has not expired, or the failure. Never pass `late` to decide something. After a merge, `outdate` and `renew` make a list old: a page that follows the action still gets it at once.
- `git` in the catalog of a page asks Git each question once in a refresh. The catalog of an action asks each time.
- `server/publish.ts` examines a worktree again when its agent, its commit or a branch of origin changes, and at least once a minute.
- `server/sources/problems.ts` gives each failure its reason, for the notice and the log. `server/sources/guard.ts` holds the commands of a service while its limit lasts. [Few points left](flows/github.md) make the pages read less often before that.

## The database

The stores of the main database reach it through `server/storage/database.ts`, and share one connection. The exceptions: `screenshots.ts` and `pages.ts` have a file and a connection of their own, and `backups.ts`, `starts.ts` and `starts-return.ts` open the main file by themselves.

- **Read a list once, then give it to the functions that need it.** Never read it again in a loop. `db.kept` keeps a list until one of its tables changes, also by another store or another process, and `createRows` checks only the records that changed. With a time in the query, use only `createRows`. What it gives is frozen, so copy a record before you change it.
- **Do not prepare the same query again.** `db.prepare` keeps each one until the database closes. Put what changes in the values, never in the text.
- **Do not read the whole history when only the open work matters.** Ask for it in the query, as `open` in `server/storage/workflows.ts` does.

An older release must open the database of a newer one, so a new need gets a table of its own. `setups` is one: it says which [setup files](flows/setup.md#the-file) were applied.

`server/refresh-queries.test.ts` counts the queries of one refresh. It fails when a list is read again, in the same refresh or the next one, and nothing changed it.

## A change

1. Every minute, `server/observe.ts` takes the work refresh, also without a page. It adds what the open projects say (`server/open-news.ts`). If it found lists that expired, it waits for the new ones and takes another. Before that, the plans of the leads, the planned agents, the designs and the workflows share one list of the agents (`listedOnce`). A start always makes its own.
2. `server/activity.ts` compares it with what the previous one showed. A source that failed reports nothing, and neither does the first read of a task list.
3. The changes and the new state are saved together in SQLite, so a restart repeats nothing.
4. `server/push.ts` sends them to the devices that asked. The page shows them in **Since you left**, using times kept in the browser.

The check of each minute finds everything alone. Between two, `server/small-look.ts` asks a tool every 5 seconds for the short list of its agents (`glance`), only while an agent that something waits for is at work. An agent that ended, failed or waits, and an answer that an agent sent with its key, ask `server/signals.ts` for a check of one work. That check takes the same lock as the one of each minute (`workflow <id>`, and the one of the design), lists the agents again and asks Git about its own project only. It skips nothing that decides a start, and only it can lead to one. After an end, signals checks what waits for the free place, in the order of the queue. A list that is older than the one that last checked a work is not used for it. Merging and the closing of a task stay with the check of each minute. A test of what happens between an answer and that check calls `byMinute` of `createDucky`.

## The other flows

`flows/` has one file for each. Read the one that you change.

## Decisions

- **Each project names its own task source**: an Asana project or parent task, the GitHub Issues of its repository, [a list that a command of the owner reads](flows/own-lists.md), or [what the owner writes](flows/alone.md). The form of a task ID tells them apart: `123` is in Asana, `owner/repo#12` is an issue, `mylist:<ID of the list>:<ID of the task>` is in a list of the owner, and `work:` starts the text of the owner. Only `owns` of each service reads this form.
- **A project says which [services](flows/services.md) it uses.** `ProjectServices` has one entry for each role: agents, tasks and code. Each one is optional: [without it](flows/alone.md), the rest still works. The page, the reads and the routes take the service from there, never from a setting for everybody.
- **A project is in Ducky because the owner added its [folder](flows/folders.md).** Paseo and Orca can know other projects. Nothing about them reaches the page.
- **The tools own the data.** Ducky stores only what they do not keep, such as the links between projects and a launch that it must not repeat. The last answers of a [paused service](flows/services.md#a-pause) are an exception, because nothing reads them again after a restart. So are the last pages, which the first page after a restart shows, and the last answers of the agent tools of [other computers](flows/computers.md), which can be away for days. The files of `server/storage/` say what.
- **"Did not answer" is not "is not there".** A reader throws when it cannot tell, and never returns an empty value instead. `keepInventories` keeps the last answers of the agent tools and `server/orchestrators/memory.ts` those of Git, until Ducky stops and for reading only. Those of another computer are also in `computerStates`, so a page shows them after a restart. An action uses `directory()`, which has only fresh answers and asks only the tools that a project uses. With `"every"`, it asks all of them. One exception: **Open**, for an agent of another computer, takes it from the last answer (`shownThere` in `server/routes/runs.ts`). It changes nothing, its project has to be in Ducky, and its tool looks for the conversation again. A launch, a message, a merge and a cleanup need this, because the owner can start an agent in any tool. So does the form where the owner chooses the tools (`everyTool`). `server/linked.ts` decides if a linked project is shown, blocked or gone.
- **One answer that does not fit a link proves nothing.** Git or a tool can be wrong for a moment. `trackProblems` stores since when in `projectProblems`, for the project and for each tool that its workflows use. For five minutes, the project is shown and blocked. Then it is unavailable, and its workflows need the owner.
- **No project is special.** Work that belongs to no project starts in the one that the owner chooses in the form, from its default branch. `placeRun` in `server/runs.ts` refuses a run without a choice, and never guesses one.
- **An account is never guessed.** `accountFor` in `shared/launch.ts` chooses it for the page and the server on this Mac. On another computer, `server/accounts-there.ts` finds [the account there](flows/computers.md#the-account-there), and the page takes that one. A lost default gives no account. Names can be email addresses, so only `/api/accounts`, `/api/setups`, `/api/stand-ins` and `/api/setup/accounts` return them, and the refusal of a command for an account that is not there. Everything else holds the ID, also what a code saves.
- **A branch has two names.** `pr.branch` is the name on this Mac, and everything in Ducky compares this one. `pr.remote` is the name on the code service, only when it differs. Only `server/branches.ts` translates between them, in `withNames`, so no other code asks the service with a name of its own. For a text or a command about the service, use `remoteName(pr)`. The name alone never proves that a pull request is the one of a task: its commit has to be in the local branch, or its number has to be known.
- **`Disk` is the only way to the files of a project**, on both sides. Nothing in `server/` imports `node:fs`, except for the data of Ducky itself and for the link of [its command](flows/command.md) in the home of the owner.
- **`server/git.ts` is the only way to Git.** It has one named function for each question and command, and `createDucky` receives it as `git`. Put a new question there. What combines several answers stays with its feature. [Git in the tests](quality.md#git-in-the-tests) says how to test it.
- **The [reading folder](flows/garden.md#where-a-look-reads) is the only lasting one that Ducky puts on a commit without a branch.** `replayOnto` makes a temporary one, and removes it at the end. `detachAt` does it, without force and without the hooks of the project. Git refuses when a file is in the way, also an ignored one, which `moveTo` would replace. Only `server/reading.ts` calls it, after it saw that nobody works there and nothing can be lost. Else it leaves the folder and makes another. The main folder never moves.
- **What is personal is not in the project.** A domain, a server, an address or a workspace is in `~/.ducky/settings.json`, beside the database. Only `server/storage/settings.ts` reads and writes it. The address of the relay, the key of this Ducky and the secrets of the paired computers are in `projects-relay.json`, also beside the database. Only `server/relay/store.ts` reads and writes that one. The page, `deploy/release.mjs`, `deploy/remote.mjs` and `deploy/setup-run.mjs` go through it, and the scripts work without the server, so it is not in SQLite. A key that a version does not know stays. A file that cannot be read is never replaced. [A check](quality.md#nothing-personal-in-the-project) looks for the rest.
- **Only `server/keys.ts` makes a key of an agent and hands it over.** An argument of a command is visible to the other accounts of the Mac. So the tools that Ducky uses are wrapped there, and each key becomes the path of a private file. Each call becomes [the command `ducky`](flows/command.md).
- **Commands, not APIs.** The server runs CLIs that are already signed in, so it stores no credentials of a service. Its own keys for the [relay](flows/relay.md) are in a private file. One exception: neither launchd nor systemd gives a service the variables of the shell, so `server/sources/variables.ts` asks the login shell for those of the public `asana-cli`. They stay in memory and go only to that command, never to an agent, a file, a log, an error or the page. See [How Asana is asked](flows/services.md#how-asana-is-asked). Another exception: `reveal` in `services/orca/show-there.ts` writes to the socket of Orca, only for **Open**, and only to the Orca of this computer. It reads the key of Orca from `orca-runtime.json` each time and never stores it.
- **Ducky writes four things to GitHub, and one to a list of the owner.** The first one is a [merge](flows/merge.md). The owner confirmed it, or lets Ducky merge in that project after the answer "Merge" of a [final check](flows/workflows.md#the-final-check). The second one starts [the checks of the default branch](flows/health.md#the-checks-again) again, after the owner confirmed it. The third one [completes an issue](flows/completions.md) whose work needed no pull request, with one comment, after the owner chose it or the final check approved the result in such a project. The fourth one is for an early task, only in a project where the owner chose **On top of the task before**: `services/github/stacks.ts` links two pull requests and changes a base, and `pushOver` force pushes the branch of that task. The fifth one is **Mark as done**: when the work on a task is over, Ducky runs [the command of the owner](flows/own-lists.md) for it, once. No agent can ask for any of them. Agents write the rest, with `gh`, when the prompt allows it. `comments` in a launch holds the account and the audience that the form showed, and the server refuses the launch if either changed.
- **Two services.** The service (`server/`) does the work and has no port. Three servers in `server/server.ts` get its requests: `command` and `dashboard`, on two sockets of this account beside the database (`command/doors.ts`), and `agents`, for [another computer](flows/computers.md#the-keys), which never listens. The dashboard (`command/dashboard/`) serves the page on port 4179, for this account of this Mac. Only with `DUCKY_PUBLIC_ORIGIN`, it also serves the paired devices, on a third socket beside the two others (`command/dashboard/devices.ts`). It checks the browser, then passes each request with `pass` of `command/service.ts`, and reads no file of the service. What got the request decides the rules, never a header alone. The [relay](flows/relay.md) is another way in for paired computers. Ducky calls it, so it opens no port, and no route answers there yet. Ducky asks the computers that joined through it.
- **A release is a commit.** It comes from GitHub, never from this folder, except with `npm run release -- local`. The Mac trusts the CI of `main`, so it only builds such a commit, [before the click](flows/updates.md) if it can. The service, of launchd on a Mac and of systemd on Ubuntu, runs `~/.ducky/current`, a link to a folder made by `deploy/release.mjs`. `deploy/setup.mjs` installs, repairs and removes it, with the one of the [dashboard](flows/updates.md#the-two-services), and `deploy/services.mjs` is the only one that writes their files. The workspace is only for development. `server/storage/backups.ts` copies the database each day and before each release, on this Mac only.
- **Agents can work on [another computer](flows/computers.md).** One connection for each computer, with SSH or through the relay, carries the questions of Git, of the files and of the agent tools. `sourceId` is the key of a project, and `root` its folder on the computer of the work.
- **Ducky stays on the computer of the owner**, a Mac or one with Ubuntu. A server of the owner only forwards requests through a tunnel that the Mac opens and that ends at the socket of the paired devices, or passes the bytes of the [relay](flows/relay.md), which it cannot read. The tunnel exists only on macOS, and only `deploy/tunnel.mjs` writes it. `deploy/gateway/` has templates. `deploy/remote.mjs` writes the real files in a folder of the owner.
