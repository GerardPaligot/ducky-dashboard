# Another computer

The agents of a project can work on another computer. Ducky stays on the Mac and asks there through one SSH process for each computer. The guide says [what the owner sees](../../../docs/guide.md#run-agents-on-another-computer).

## Places

`shared/places.ts` is the only code that builds or reads the name of a computer. This Mac is `undefined` and has no name, so its paths and IDs are those of always.

- A folder elsewhere is `computer-1a2b3c4d:/path`, an agent is `computer-1a2b3c4d_<ID>`. `join`, `dirname` and `basename` work on a place. `isAbsolute` does not: use `isFolder`.
- `sourceId` is the first folder of a project, its **home**. It stays the key of the settings, the limits, the history and `enabled()`.
- `root` is its folder on the computer of the work. Git, the files, `catalog.sources` and the tools need this one. `located` and `rootAt` in `server/located.ts` give it. `server/located.test.ts` refuses a question to Git with a `sourceId`.
- `computer` in a launch is the only place that says where a task works. A workflow, a design or a result reads it from the launch with its ID (`whereOfWork`). What follows a launch copies it, and `server/launch.ts` refuses another one. Without a launch, the project **Runs on** the checkout with `runs`, or on this Mac.

## The connection

1. `server/computers/link.ts` starts `ssh` without a shell and sends it `helper.py`, which speaks one JSON object on each line. Nothing is installed there. The helper needs only Python 3.
2. `Disk` is the only way to the files of a project, and `Run` the only way to start a program. Both have one version for the Mac and one that goes through the helper. `server/computers/disk.test.ts` refuses `node:fs` in `server/`, except in the files about Ducky's own data.
3. `server/computers/git.ts` sends each question to the Git of its computer. Its table has a line for each question, so a new one does not compile without it.
4. `createOrcaAt` and `createPaseoAt` are the adapters for one computer. `server/orchestrators/together.ts` makes one tool of them.
5. What another computer says can be a trap. `placeOn` and the list of a folder refuse `.` and `..`, and `diskOf` refuses a path without a computer that is not absolute, because `join` can take the name away.
6. A computer that does not answer throws `ComputerAway`. Never turn it into "not there", because Ducky would then delete or repeat work. The pages read the last inventory from `computerStates`, and an action never does, except Open: it changes nothing, and its tool looks for the conversation again. One that is only late throws `ComputerSlow`: `isAway` is true for both, and `isSlow` only for this one. `server/computers/tool-states.ts` decides for each tool. A late one is slow for 2 minutes, then silent. One that fails is silent at once.
7. After a lost connection, a question is refused and never asked again by itself.

`server/computers/slow-log.ts` writes the lines of the log about a slow computer, with its number in the list, and never a name, an address or a path. These get one: a list of agents that is late, a question at the limit of the connection or of a page, and a command that the helper stopped at its own limit. A command on this Mac, such as each one of Orca, gets none of its own. A late answer gets a second line. A lost connection or a stopped command gives none. The small question that measures SSH is `ping`, which the helper answers outside its pools, and the time that Ducky itself was busy is not in it.

## The keys

`createDucky` has a third HTTP server, `agents`, which never listens. The helper opens `~/.ducky-agents/<computer>/ducky.sock`, and each connection to it becomes one of this server. The server decides the rules, never a header: `admit` refuses each route that is not one of an agent key. `server/keys.ts` writes the file of a key on the Mac first, then there. It turns each call of the prompt into [the command `ducky`](command.md), which `server/command.ts` writes in `~/.ducky-agents/<computer>`. Without Node.js 22 there, the call stays `curl`, with `--unix-socket` and the file in the place of the header. `server/keys-end.ts` removes the one there first. While the computer is away, both stay.

## Starts and waits

- `slots.held` looks at the computer first. When it is away, the queue has `computer`, and it holds back nobody else. A full one has `by: "mac"` and `full`.
- A slow list never sets `awaySince`, and the last list is enough to go on. A start there waits only for the next check.
- The time that a computer is away does not count for a limit. Each new wait goes in the [tables of the tests](../quality.md#how-to-add-a-state).
- `awaySince` in the snapshot says since when the computer, or one of its tools, does not answer. **Needs you** and the waits read the same thing. A computer that SSH cannot reach is not asked in another way either.
- A start that lost its answer is `uncertain`. `server/unclear.ts` waits 5 minutes, then reads the agents, the worktrees and the branches there. Only when nothing of it is there does it release the ID, and the next check starts it once. On the Mac, the owner looks. A message is never sent again.
- `lacksSkills` in `server/elsewhere.ts` looks for the skill of the [harness](launch.md#the-harness) of a start, there and on this Mac, and for the one of a task service only there. `skillsIn` in `server/computers/skills.ts` reads the files, for Paseo and for Orca, because no agent tool lists the skills of another computer. `codexPlugins` reads those of Codex. A plugin counts only if the settings of the account or of the project turn it on. `settingsThere` in `services/orca/settings.ts` finds the folder of the account that the start will use, because each account that Orca manages has its own. A failed read or a lost connection gives 502, which is never a problem of a step. What was read but has another format is "unknown". For a task service, the start goes on, with a note in the log. For the plugin of the harness, nothing starts.
- Orca refuses some commands for another computer, such as `account` and `skills installed`. `services/orca/skills.test.ts` has their list, and fails if Ducky sends one through the pairing.

## The account there

- `server/accounts-there.ts` is the only code that decides which account is used there. `findThere` has the rules: the same `owner`, then the one that the owner allowed, else nothing starts. An account that its tool does not list uses the usual one there.
- `owner` is a hash of the email and the organization, from `ownerOf`. Claude and Codex have none without an organization, because one email can be in several. It is in `KnownAccount` only, and no answer to the page has it. The adapters read it: Orca from its list, Paseo from its diagnostic, which says none for Codex.
- An account that the owner chose there is `computer-1a2b3c4d_<ID>`, as an agent. A plain ID is one of the Mac. `accountOn` builds it.
- `standIns` in SQLite has the allowed ones, with both owners. A row counts only while both are the same, because `system` can become another person.
- Orca does not answer `account` commands through a pairing. `services/orca/command.ts` runs its command there through SSH, and only when both reach the same `runtimeId`.
- A refusal gives `error` without a name, and `account` with the ID on the Mac. `AccountReason` in the page adds the name, because a reason can reach a prompt or the log.
- What waits has `queue.tool.account`, and its card says **Account missing**. `server/tools.ts` keeps the reason for 5 minutes, then the next check looks again. A list that could not be read is no missing account: it gives no card, and the next check asks again.
- A form asks `GET /api/accounts` with `account` and shows `there`. It never takes another account by itself. `GET /api/setups` answers for a bot that is not started, with the model too.

## Computers, checks and clones

- `settings.json` has the computers, because their names and addresses are personal. Only `GET /api/computers` gives the SSH name, and never to a paired device.
- `server/computers/check.ts` has one line for each check, with its help. A service adds its own with `elsewhere` in its adapter, and a `Refusal` of it takes the place of the usual help. The checks run again before the first start of each connection.
- `showThere` in `services/orca/show-there.ts` shows an agent of another computer in the Orca of this Mac. It is the only way to do it, and the only place with a request that is not a public command of Orca. Orca also says yes for a chat that does not exist, so `showThere` looks for it first.
- `server/computers/clone.ts` clones into a folder beside the last one, then renames it. Each step can be done again. A checkout is saved only once each tool there has the folder. For Orca, this also proves that SSH and Orca reach the same computer.
- A computer or one of its tools cannot be turned off while work needs it (`held.ts`).

## The page

`shared/state/computers.ts` answers where something is and what it is called. `whereName` gives "this Mac" or the name. A prompt has `hereIn`, which gives "this Mac" or "this computer" and never a name. The texts of the Mac must stay the same, because approved prompts are compared.

A form that starts an agent uses `useWhichComputer`, and everything after it follows that computer: the tools, the accounts and the models.

## Tests

`pretend.fixture.ts` is a computer in memory, with a disk of its own, its own Git and its own answers of the tools. It can be away, slow, or lose an answer before or after the action. `helper.test.ts` starts the real helper with `python3`, without SSH. No test uses SSH, so try a change of `ssh.ts` or `helper.py` on a real computer, only with the owner.
