# The command `ducky` and the events

One command for the terminal of the owner, for scripts and for the agents. The guide says [what the owner sees](../../../docs/guide.md#use-ducky-from-a-terminal).

## Where it is

- `command/commands.ts` is the one list. A new command is one entry there, with its options, its example and its [kind](#who-can-use-a-command). `help` prints the list.
- `command/service.ts` is the only code that knows the socket and the key, and that calls Ducky. `where` finds the socket, and sends nothing when only a port or an address is set, because that could be another Ducky. It reads the key only when it sends, never follows a redirect, and sends a key to no other address.
- `command/answers.ts` reads only the fields that a text prints, so a newer Ducky can add some. Each text goes through `clean`, because a title can hold what moves the cursor of a terminal. `--json` prints the bytes of Ducky.
- `command/project.ts` finds the project with `GET /api/here`. The folder wins over the repository. The login in the address of `origin` never leaves.
- `shared/state/` decides everything about needs and tasks, as for the [answers](state.md). Never decide in the command. Its `*-words.ts` files have what the page and the command both say.
- `command/dashboard/addresses.ts` has the command of each call of the page. A new call does not compile without it, or without a reason.
- `command/work.ts` has the commands that change the work. They send only the name of an action and its values, and [a code](confirmations.md) comes before the change. Never build a request of the page here.
- `command/run.ts` starts an agent without a task, and its action is `server/actions/run.ts`.
- `command/show.ts` has one row for each read of the page that no other command has. `command/outline.ts` prints any answer as names and values, so a new field needs nothing here. The route has `owned`, which refuses it to a bot with the command. Only the one of the events has not, because a bot could already read them.
- `command/dashboard/index.ts` is also `ducky dashboard`. Like `join`, it needs the folder of Ducky, so the installed command, which is one file, only says where to run it.
- `command/setup.ts` and `command/setup-file.ts` have those that show and change [the setup](setup.md), with the same rule.

The command runs apart from the server, also on another computer. It imports only what fits in one file, and never `server/`.

## How it gets on a computer

1. `server/command.ts` packs `command/` into `ducky.mjs` with esbuild, and writes the launcher `ducky` beside it. The launcher has the socket and the path of Node.js, and on another computer the address too. Its second line is a hash of all of them, so the same one is not written again elsewhere.
2. `at(computer, keyFile)` gives the path of the launcher. Each start and each message with a key first runs `ask /api/none` there, which shows that the command runs and reaches the service. If it fails, `version` says which of the two is wrong. Then it throws `NotStarted` with what to do, and nothing starts. It remembers a success and a failure for one minute. A computer that is away is a wait, as everywhere. An open page reads the overview at least every 15 seconds, and `keepReady()` then runs the same check in the background, every 30 seconds at most, for this computer and each one that is connected. So a click finds it done. That check has a file without a key, `no-key.header`. When it fails, the success of before no longer counts, and the next start runs the command itself and says why.
3. `install()` adds the link `~/.local/bin/ducky`. Only the installed version calls it. `server/command-link.ts` replaces and removes only a link of Ducky. `deploy/setup-run.mjs` uses it for a removal and for a first installation that failed.

The folder is `<database>-command`, so a copy with its own database has its own command.

## How an agent gets it

`sendCall` and `readCall` in `shared/call.ts` write every call, with the blank `<command of Ducky>` and the blank of the key. The owner approves this text. `server/keys.ts` hands a prompt over: it writes the file of the key, and `giveCommand` puts the command and that file in each call that has this key. Text of the owner that looks like a call has no key, so it stays.

- Write a new call only with `shared/call.ts`. `server/keys-command.test.ts` fails when a prompt has a `curl`.
- An agent never gets `curl`. Only one that started before the prompts had the command still uses it. `before/prompts.ts` changes the calls of a prompt that was approved before, when it is compared and when it is sent, and `before/README.md` says when this can go.
- `ask` prints the answer as it came. A refusal goes to the output too, and ends with 1, because the agent has to read it.

## Who can use a command

Each command has one `kind`, and does not compile without it:

- `reads` changes nothing, so a bot can use it.
- `job` is `ask`, which a bot uses with its key.
- `owner` is refused to a bot. One that asks no service, such as `join`, also has `local`, and `run` asks `GET /api/command` first when an agent is around it.

1. `command/signs.ts` finds the ID that Orca or Paseo gave to an agent, in the variables of the command and of the programs that started it. The names of these variables are in `caller` of each tool, in `services/`. No other variable leaves that file.
   When Claude Code or Codex runs in a terminal of Orca, there is no ID, and the command says only that.
2. Each request has `X-Ducky-Action`, and each one that is not a simple read has `X-Ducky-Caller` (`shared/caller.ts`).
3. `admit` in `server/access.ts` asks the rule about each route that `isForOwner` names: every change that no key opens, what only this Mac reads, and each read with `owned`. A route of a key never asks it.
4. `server/caller-rule.ts` is the one place that decides. A bot is an `agentId` in `projects.starts()`, or an agent that one of these started. Never use `launchId` or `existingAgentId`, because an agent of the owner can have them. Of several bots, it takes the last one in the header, which is the farthest parent. While the ID of a bot is not known, such as during its start or in a terminal, the answer is that Ducky cannot tell.
5. `server/storage/refusals.ts` keeps each refusal of a bot, for the Overview and for [Needs you](needs.md).

`admit` also refuses the command every change that is not in `ofCommand`, so that it cannot skip [the code](confirmations.md).

A new command needs only its `kind`, and its line in `command/kinds.quick.test.ts`. One that only reads needs nothing else. One that changes something also needs [an action in `server/actions/`](confirmations.md#add-a-command), because `admit` refuses it every address of the page. The service needs no rule about bots for it: a new change is for the owner by default.

It is not a wall. The guide lists [the known ways around](../../../docs/guide.md#what-a-bot-cannot-do-with-it). Without `X-Ducky-Command`, a request on the socket of the command opens only the address of its key.

A test can run inside a bot, so give its `signs`, or start `command/alone.fixture.ts`.

## Versions

`X-Ducky-Command` has the number of `shared/command-version.ts`, in each request and each answer. The command uses it only to say which of the two is older, when it cannot read an answer. Raise it when an old command no longer understands Ducky, or the other way around.

## Events

`POST /api/events` saves one, and `GET /api/events` lists those of a project. `server/storage/events.ts` has the limits: 20 of a type in an hour, 30 days, 1,000 for a project.

An event is the text of a stranger. Alone, it starts nothing. Only `server/own-events.ts` reads it, with `after(projectId, id)`, for the [bots with a job of the owner](own-bots.md#the-events-of-the-scripts). The one agent that gets its text is the question to the Chief of Staff, which quotes it as data. `server/events.test.ts` and `server/own-scripts.test.ts` check this with an event that gives an order. What will use events one day must keep this rule.
