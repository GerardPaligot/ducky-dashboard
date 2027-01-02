# What needs the owner and where each task is, as answers

Three commands say in words what the page shows. A script, or a conversation that the owner has with an agent, can read them with `--json` without knowing a rule. They only read. The command asks the addresses below through its own socket, which only the account of Ducky can open. The page and a paired device have no call for them, and the key of a bot does not open them.

| Command               | Address                          | What it answers                                                                                                                                      |
| --------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ducky needs`         | `GET /api/needs?project=<id>`    | What needs the owner. Without `project`, the panel **Needs you**                                                                                     |
| `ducky tasks`         | `GET /api/work?project=<id>`     | The open tasks of each project, in the order of its page, and those that none has                                                                    |
| `ducky task <number>` | `GET /api/work/<task>?project=…` | One task: also its needs, its steps, its agents and its last report. The ID of the task is one part of the address, so `/` is `%2F` and `#` is `%23` |

## Where it is

1. `server/state.ts` finds what Ducky saved. It is the only file that knows where: `overview.last()`, `projectView(id).last()`, and the database for the history of one task. It never starts a refresh or waits for one, and never counts as an open page.
2. `shared/state/answers.ts` makes the answers with the rules of the page: `needs`, `queue`, `pageOf` and `stageOf`. The demo uses it too. `Saved` is what it gets.
3. `shared/state/missing.ts` says what did not answer.
4. `shared/schema/state.ts` has the fields. The route sends nothing else, so no folder, account or name of a colleague leaves.

A list gives `queue` once to `stageOf`, in `queued`, and asks for `short`, which leaves the lines out. `shared/state/answers.test.ts` compares each answer with the way of the page. It has a line for each kind of need, and a new kind does not compile without one.

## The fields that every answer has

- `readAt` and `age` are about the oldest part, so the answer is never older than it says. A project has its own too. A source that is paused or silent counts from its last read, so a pause makes the age grow while `complete` stays true.
- `complete` is false while `missing` has a line. Then an empty list does not mean that nothing needs the owner.
- `missing` has the `source`, its `name`, the `reason`, and `projectId` when it is about one project. A failure that only the page of a project knows is in the answers that read this page, not in `/api/needs` without a project.
- `behind` is there when something changed since. The next refresh has it.

## The fields to know

- `needs`: `count` is the number of the panel. An item of several projects is there once, with all of them in `projects`. `outside` has what no project has, and it is not in the count. A pull request of a project that only waits for a review is in neither, as in the [panel](needs.md).
- `work`: `listed` is false for a project whose page nobody opened, so Ducky never read its list. Its tasks are then only those of the owner.
- `state` has the label, the tone and the text of the card. `path` and `next` are absent when Ducky would have to guess.
- `plan` is the step of the task in a plan. Its `id` is the one of the version that runs, and `name` is "Plan" for a plan without a name.
- `steps` of one task have in `state` the words of the list of the steps, such as "Working" or "Waiting for the tool". `stepLabel` in `shared/state/run-step.ts` gives them to both.
- `waits.you` says who the step waits for: the owner, or something else.

When the overview is newer than the kept page of a project, `caughtUp` in `answers.ts` adds the agents, the pull requests and the tasks that it knows. A pull request or a task that ended since can still be there, and the age of the project says how old its page is.

## The refusals

| Status | When                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------ |
| 404    | The project is not in Ducky, no saved list has the task, or the address does not hold the ID of a task |
| 409    | Ducky has not read anything yet, or the task is in several projects. Then `projects` names them        |

A badly encoded ID gives the last 404: `/` is `%2F` and `#` is `%23`.

A project that is linked but not available is not a refusal: its reason is in `missing`.
