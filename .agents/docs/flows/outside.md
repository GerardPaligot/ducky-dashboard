# A text from outside

Somebody who is not in the project can write an issue or a comment in a public repository. `shared/outside.ts` says what "from outside" means, once for tasks and comments: the repository is not known as private, and the author is not the owner of this Mac, nor an owner, a member or a collaborator. A bot and an unknown author are outside.

1. A list only gives the label (`task.outside`). Before each start, `readOrigin` reads one task alone, without a cache: its text, its author and the relation of the author to the repository. `services/github/origin.ts` does it. A service where no stranger can write answers `"inside"`.
2. `createOutside` in `server/outside.ts` wraps each agent tool with `guard`. Only `server/context.ts` has the raw tools, so nothing else can start an agent without it. `launch`, `launchIn`, `send` and `reply` take an `About` as their last argument: the tasks that the agent works on, or `none` with the reason. A pull request counts for each task that it links, except in a run outside a project (`startRun` in `server/runs.ts`): its request only has the task, and the pull request is a link in the instructions. Its prompt has `commentRule`, and without a task `maybeFork` too.
3. The guard refuses a text that the owner did not confirm, with `NotConfirmed`. Its answer has `confirm`, the ID of the task. It looks before the start and again in `ready`, just before the agent gets its prompt. A read that fails refuses too.
4. The prompt gets the confirmed text at its end (`confirmedPrompt`), with each line quoted. The approved prompt in the record does not have it.
   A task that no command of the agent can read, and that is not from outside, gets its text there too (`givenPrompt`). Only [a list of the owner](own-lists.md) has such tasks. The guard reads the text once, and the agent gets exactly what it checked. Only a name or a link that would load the plugin of the owner gets [a space](plugin.md#why-no-agent-sees-it) after that.
5. A message to an agent that already works on the task passes after a change of the text. `worksOn` looks for its launch.
6. The table `outsideTexts` has the last text that the owner confirmed for each task. The routes of `server/routes/outside.ts` read and confirm it. Only the page has access, never the key of an agent. A confirmation has the digest that the owner read, and is refused if the text is another one now.
7. What waits is `asked` in the snapshot. It is only in memory, because planned work asks again each minute. A workflow waits too, and never stops for this reason. `outsideNeeds` in `shared/state/outside.ts` puts it in [Needs you](needs.md).

On the page, the note of a refused start has **Read and confirm** (`confirm` of a [click](clicks.md#rules)). A form that starts an agent then opens again with the text in its own place, so that it keeps what the owner wrote. Any other start opens the dialog of the text.

## A merge

`merge` in `server/merge.ts` takes a `Decider`: the owner, who clicked, [the command](#the-command), or Ducky, with the task. For Ducky, `whyClick` refuses a task from outside and each issue from outside that the merge closes, also after a confirmation. `server/completions.ts` asks the same before Ducky completes a task without a pull request.

## The command

A bot can read a text of a stranger and then run [the command](command.md) as if it were the owner. So `ducky merge`, `ducky complete` and the other actions that end work need a click as soon as one text is from outside, also after a confirmation.

- `whyPage` in `server/outside.ts` gets the tasks and the pull requests, and gives the sentence and the link of the page, or nothing. It asks `hasOutside` and `pullHasOutside` of the service, without a cache: each author and each last editor of the text, of the comments and of the reviews. An editor of another text counts as outside until a text of the same thread shows that they are of the team. A read that fails counts as outside.
- `pullsOfWork` in `server/work-pulls.ts` finds the pull requests of a task in any state: those of its runs, its starts, its agents and its branches, and those that the service links. It throws when it cannot read one, and the answer is then the page.
- `readWork` and `whyOnPage` in `server/actions/why-page.ts` put both together for an action. They count the sub tasks of a [split](splits.md) as the same work.
- `check` and `message` ask the same where Ducky merges by itself, because an answer "Merge" can follow their text.
- `merge` asks `whyPage` beside its last look at the pull request, for the decider `command`. So a text that arrives during the confirmation stops it too. It asks about every pull request of the work, not only the one that it merges.

An action that ends work in a new way uses `readWork`. `server/outside-command.test.ts` has the cases.

## A new start or a new merge

- **A new start or message** uses the tool of the context and gives its `About`. `server/gate.test.ts` counts these calls in each file, so change its table and add a case to `server/outside-starts.test.ts`. A new use in `profiles` does not compile without a case.
- **A method that sends nothing to an agent** gets another name than these four.
- **A new use** says in `fork` what it does with a pull request from a fork: `refused` when it runs code, `writes` when it changes code, `reads` for the rest.
- **A new prompt that reads a task or comments** has `commentRule`.

## What it cannot do

A prompt is no wall. The agent can still open GitHub and read the live issue. With the account of the owner, it can also call the page and confirm. The conversations of a project, a plan and the Gardener read tasks from outside as information, without a confirmation. A run outside a project on a pull request alone starts without a confirmation too, also when that pull request links an issue from outside. Ducky does not know its origin there, so only the prompt says to run nothing of a fork.
