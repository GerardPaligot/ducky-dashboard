# Another computer

The agents of a project can work on another computer. Ducky stays on the Mac and asks there through one connection for each computer: an SSH process, or the [relay](relay.md) for a computer that joined. The guide says [what the owner sees](../../../docs/guide.md#run-agents-on-another-computer).

## Places

`shared/places.ts` is the only code that builds or reads the name of a computer. This Mac is `undefined` and has no name, so its paths and IDs are those of always.

- A folder elsewhere is `computer-1a2b3c4d:/path`, an agent is `computer-1a2b3c4d_<ID>`. `join`, `dirname` and `basename` work on a place. `isAbsolute` does not: use `isFolder`.
- `sourceId` is the first folder of a project, its **home**. It stays the key of the settings, the limits, the history and `enabled()`.
- `root` is its folder on the computer of the work. Git, the files, `catalog.sources` and the tools need this one. `located` and `rootAt` in `server/located.ts` give it. `server/located.test.ts` refuses a question to Git with a `sourceId`.
- `computer` in a launch is the only place that says where a task works. A workflow, a design or a result reads it from the launch with its ID (`whereOfWork`). What follows a launch copies it, and `server/launch.ts` refuses another one. A message to an agent needs none: `server/launch.ts` takes the computer from the ID of the agent. Without a launch, the project **Runs on** the checkout with `runs`, or on this Mac.

## The connection

1. `server/computers/link.ts` opens the way of its computer and sends `helper.py` through it, which speaks one JSON object on each line. The helper needs only Python 3. With SSH, nothing is installed there.
2. `Disk` is the only way to the files of a project, and `Run` the only way to start a program. Both have one version for the Mac and one that goes through the helper. `server/computers/disk.test.ts` refuses `node:fs` in `server/`, except in the files about Ducky's own data.
3. `server/computers/git.ts` sends each question to the Git of its computer. Its table has a line for each question, so a new one does not compile without it.
4. `createOrcaAt` and `createPaseoAt` are the adapters for one computer. `server/orchestrators/together.ts` makes one tool of them.
5. What another computer says can be a trap. `placeOn` and the list of a folder refuse `.` and `..`, and `diskOf` refuses a path without a computer that is not absolute, because `join` can take the name away.
6. A computer that does not answer throws `ComputerAway`. Never turn it into "not there", because Ducky would then delete or repeat work. The pages read the last inventory from `computerStates`, and an action never does, except Open: it changes nothing, and its tool looks for the conversation again. One that is only late throws `ComputerSlow`: `isAway` is true for both, and `isSlow` only for this one. `server/computers/tool-states.ts` decides for each tool. A late one is slow for 2 minutes, then silent. One that fails is silent at once.
7. After a lost connection, a question is refused and never asked again by itself.

### The two ways

`way.ts` has the shape of a process for both. `sameWay` in `shared/schema/computers.ts` says if two computers are reached in the same way.

- **SSH** (`ssh.ts`). Ducky starts `ssh` without a shell. Its exit code and its last words say why it ended.
- **The relay** (`joined.ts`). The computer calls Ducky, so Ducky can only take a connection that is there, once. `listen` tells the link when a new one came. On the computer, `serveJoined` in `command/joined-serve.ts` writes `{"joined":1}` and starts the helper only at the first bytes of Ducky. At its end it writes `{"exit":<code>}`, because there is no process to ask. A `joined` below `joinedLeast` is too old, and its state is `missing`.

`hello` of the helper says `knows`: whether `~/.ducky-agents/<computer>` was already there. The ID is random, so this proves that another way leads to the same account. `computers.knows` asks it with a link that is only a trial. It never asks `listen`, so it makes nothing there.

`command/joined.ts` is the service on a computer that joined. `ducky join` copies the code to `~/.ducky-computer/app`, so a change of the clone does not touch it. SIGTERM to the helper ends its commands too. The end of its input lets them finish.

### Off counts as away

`computers.isAway` is true for a computer that is off and still in the settings, and `backAt` is then now. So its work waits without a limit. It has no card in **Needs you**, because the owner turned it off.

### The log of a slow computer

`server/computers/slow-log.ts` writes the lines of the log about a slow computer, with its number in the list, and never a name, an address or a path. These get one: a list of agents that is late, a question at the limit of the connection or of a page, and a command that the helper stopped at its own limit. The commands of Orca run on the other computer too, so a late one gets its line as "agent tool". Only the questions of `showThere`, which run on this Mac, get none. A late answer gets a second line. A lost connection or a stopped command gives none. The small question that measures the connection is `ping`, which the helper answers outside its pools, and the time that Ducky itself was busy is not in it.

## The keys

`createDucky` has a third HTTP server, `agents`, which never listens. The helper opens `~/.ducky-agents/<computer>/ducky.sock`, and each connection to it becomes one of this server. The server decides the rules, never a header: `admit` refuses each route that is not one of an agent key. `server/keys.ts` writes the file of a key on the Mac first, then there. It turns each call of the prompt into [the command `ducky`](command.md), which `server/command.ts` writes in `~/.ducky-agents/<computer>`. Without Node.js 22 there, the call stays `curl`, with `--unix-socket` and the file in the place of the header. `server/keys-end.ts` removes the one there first. While the computer is away, both stay.

## Starts and waits

- `slots.held` looks at the computer first. When it is away, the queue has `computer`, and it holds back nobody else. A full one has `by: "mac"` and `full`.
- A slow list never sets `awaySince`, and the last list is enough to go on. A start there waits only for the next check.
- The time that a computer is away does not count for a limit. Each new wait goes in the [tables of the tests](../quality.md#how-to-add-a-state).
- `awaySince` in the snapshot says since when the computer, or one of its tools, does not answer. **Needs you** and the waits read the same thing. Ducky never tries the other way by itself.
- A start that lost its answer is `uncertain`. `server/unclear.ts` waits 5 minutes, then reads the agents, the worktrees and the branches there. An agent that is there counts at once. Anything else counts only once the computer is back for 5 minutes, because the clock of an old start stops while the computer sleeps, and its agent can appear just after. Only when nothing of it is there does it release the ID, and the next check starts it once. On the Mac, the owner looks. A message is never sent again.
- `lacksSkills` in `server/elsewhere.ts` looks for the skill of the [harness](launch.md#the-harness) of a start, there and on this Mac, and for the one of a task service only there. `skillsIn` in `server/computers/skills.ts` reads the files, for Paseo and for Orca, because no agent tool lists the skills of another computer. `codexPlugins` reads those of Codex. A plugin counts only if the settings of the account or of the project turn it on. `settingsThere` in `services/orca/settings.ts` finds the folder of the account that the start will use, because each account that Orca manages has its own. A failed read or a lost connection gives 502, which is never a problem of a step. What was read but has another format is "unknown". For a task service, the start goes on, with a note in the log. For the plugin of the harness, nothing starts.
- The Orca of another computer runs each command there, through the connection, and never through a pairing. A pairing only opens windows from the Mac.

## The account there

- `server/accounts-there.ts` is the only code that decides which account is used there. `findThere` has the rules: the same `owner`, then the one that the owner allowed, else nothing starts. An account that its tool does not list uses the usual one there.
- `owner` is a hash of the email and the organization, from `ownerOf`. Claude and Codex have none without an organization, because one email can be in several. It is in `KnownAccount` only, and no answer to the page has it. The adapters read it: Orca from its list, Paseo from its diagnostic, which says none for Codex.
- An account that the owner chose there is `computer-1a2b3c4d_<ID>`, as an agent. A plain ID is one of the Mac. `accountOn` builds it.
- `standIns` in SQLite has the allowed ones, with both owners. A row counts only while both are the same, because `system` can become another person.
- `services/orca/command.ts` finds the command of Orca there: the first one that is not the screen reader and answers `status`. It keeps this one until a failure that is no refusal of Orca.
- A refusal gives `error` without a name, and `account` with the ID on the Mac. `AccountReason` in the page adds the name, because a reason can reach a prompt or the log.
- What waits has `queue.tool.account`, and its card says **Account missing**. `server/tools.ts` keeps the reason for 5 minutes, then the next check looks again. A list that could not be read is no missing account: it gives no card, and the next check asks again.
- A form asks `GET /api/accounts` with `account` and shows `there`. It never takes another account by itself. `GET /api/setups` answers for a bot that is not started, with the model too.

## Computers, checks and clones

- `settings.json` has the computers, because their names and addresses are personal. Only `GET /api/computers` and `GET /api/setup/computers`, for the command, give the SSH name and the pairing, and never to a paired device. `ssh` stays required in the file and is `joined.invalid` for a computer that never had it, and `there` means an Orca without a pairing. The version before could not read the file otherwise.
- `server/computers/check.ts` has one line for each check, with its help. A service adds its own with `elsewhere` in its adapter, and a `Refusal` of it takes the place of the usual help. The checks run again before the first start of each connection.
- `showThere` in `services/orca/show-there.ts` shows an agent of another computer in the Orca of this Mac. It is the only way to do it, and the only place with a request that is not a public command of Orca. Orca also says yes for a chat that does not exist, so `showThere` looks for it first, through the pairing of the Orca of this Mac. It is the only thing that needs this pairing.
- `server/computers/clone.ts` clones into a folder beside the last one, then renames it. Each step can be done again. A checkout is saved only once each tool there has the folder.
- With SSH, a computer cannot be turned off while work needs it (`held.ts`). One that joined can, and its work waits. One of its tools can never be turned off then, also while the computer is off.
- Another way to a computer with work or a checkout needs the proof of `knows`. From one SSH name to another, nothing can prove it, so work refuses it.
- **Folders** is only for macOS, which keeps some folders from programs. It can also wait for an answer on the screen of that Mac, which must not count as a slow connection.

## The page

`shared/state/computers.ts` answers where something is and what it is called. `whereName` gives "this Mac" or the name. A prompt has `hereIn`, which gives "this Mac" or "this computer" and never a name. The texts of the Mac must stay the same, because approved prompts are compared.

A form that starts an agent uses `useWhichComputer`, and everything after it follows that computer: the tools, the accounts and the models.

## Tests

`pretend.fixture.ts` is a computer in memory, with a disk of its own, its own Git and its own answers of the tools. It can be away, slow, or lose an answer before or after the action. `helper.test.ts` starts the real helper with `python3`, once in place of SSH and once through a real relay (`ways.fixture.ts`). `ways.test.ts` cuts, slows and changes the connection. No test uses SSH, so try a change of `ssh.ts` or `helper.py` on a real computer, only with the owner.
