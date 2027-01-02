# Codes: a command that changes something

A command of the owner says what it will do before it does it. The guide says [what the owner sees](../../../docs/guide.md#use-ducky-from-a-terminal).

## How it works

1. `command/confirm.ts` sends the name of an action and its values to `POST /api/confirmations/propose`. It builds no request of the page.
2. The action in `server/actions/` makes a **draft**: the address and the body that the page would send, what the owner reads, and what else must stay the same. Nothing changes. `server/confirmations.ts` saves it with a code.
3. With the code, or after a yes in a terminal, `POST /api/confirmations/confirm` makes the draft again with the same random IDs. Only an equal draft runs. Another one comes back as `changed`, with a new code.
4. It calls the handler of the page with the saved request, then saves how it ended. The same code gives this end again and runs nothing.

| State     | What happened                                                       | Exit code |
| --------- | ------------------------------------------------------------------- | --------- |
| `shown`   | Nothing. Here is the code.                                          | 0         |
| `done`    | It worked.                                                          | 0         |
| `changed` | Nothing. A fact is different since the code, so there is a new one. | 1         |
| `refused` | Nothing. It says why.                                               | 1         |
| `page`    | Nothing. Only a click can do it, and here is the link.              | 1         |
| `unknown` | Nobody knows. The same command looks again.                         | 3         |

## The rules

- A code works once, for 15 minutes, for one action, one project and the same values. Two codes of one target, such as a task or a pull request, never both count.
- A lost answer is looked up with `happened`, and never sent again. When it cannot tell, the end stays `unknown`.
- An action with two steps names in `keeps` the IDs of what the first one saved, such as the text of an idea. If `happened` answers `saved`, nothing started: the next proposal uses these IDs again, so the text is not saved twice.
- `shown` and `seen` never have what changes alone, such as an age, because each confirmation would then be `changed`. A warning that does, such as how much an account used, goes in `passing`: the owner reads it, and no code depends on it.
- A prompt stays only until its code ends. The record goes a day later.
- `admit` in `server/access.ts` refuses a request of the command to every address of the page, so the code cannot be skipped. The list `ofCommand` has the few addresses that it can use.
- `place` says what an action is about: `project` by default, `team` for a project or a team, and `ducky` for all of Ducky, which takes no project.
- `asks` in a draft is for an action with `needsCode: false` that needs a code only for some values, such as a setting that gives a right. It is only `true`, and the reason goes in `warnings`. Without it, the draft runs at once. Such an action also has `asks: true` itself, which the help shows, and needs `happened`.
- `once` gives what the owner sees a single time, such as the key of a device. It is never saved, so the same code does not give it again.
- A text from outside gives `page`. Never confirm it here.
- What ends work, and a message that can lead to a merge without the owner, asks [`whyPage`](outside.md#the-command) in its draft, so at the proposal and again at the confirmation.
- A merge has `run` in place of the handler of the page, because [who decides](merge.md#with-the-command) is not the same. No other action needs it.

## Add a command

1. Write its action in the file of its part in `server/actions/`, with `define`, and add it to `actions` in `index.ts`. Take the facts from `workOf` or `startFacts`, which read what the page reads, and its sentences from `shared/`.
2. Give `seen` what must stay the same and is not in the request, such as a commit. Give `target` what it changes.
3. Write `happened`: what is saved says if it worked. Each action with a code needs it. What it needs goes in `seen` or in an ID of `id("…")`, because the request is removed.
4. With `needsCode: false`, it runs at once through `POST /api/actions`, unless its draft has `asks`. Only where the page asks for no confirmation, and where nothing starts and no work ends. `ducky do` then says "It needs no code."
5. An action of `ducky do`, or of a group of [the setup](setup.md), gets its words from its `command`, its `name` and its `values`, so it needs nothing in `command/`. Any other one needs its line in `command/work.ts`, or a file of its own as `command/run.ts`, and its [kind](command.md#who-can-use-a-command) `owner` in `command/kinds.quick.test.ts`.

`server/actions/actions.quick.test.ts` fails for a new change of the owner without an action, until it is in one of its lists with a reason. An address can take several kinds of change: `server/actions/kinds.quick.test.ts` needs the action of each kind, and each read of the page needs a command, or its reason in `command/dashboard/addresses.ts`. Almost every read has one: [`ducky show`](command.md#where-it-is) is where a new one goes.

## Tests

`server/confirmations.quick.test.ts` has the codes with an invented action, and `server/confirmations.test.ts` has the restarts and the lost answers. `server/actions/drafts.quick.test.ts` takes the actions of the plans, the lessons, the principles and the marks through a code and a lost answer, with the demo data, so add a line there. `server/start-same.test.ts` compares a start with the one of the form. `command/flows/` takes whole tasks through the command, and compares it with the page after each step. Its `twice` also loses an answer, then expects that the same code finds the end.
