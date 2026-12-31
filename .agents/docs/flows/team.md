# My team

My team holds the usual bots of the owner and their workflow. A project can follow it. One change of My team then changes every project that follows, after one confirmation.

My team is one more place in the tables of the bots, the workflows, the rules, the places of the reviews and the limits. Its `sourceId` is `teamId` in `shared/schema/team.ts`. No checkout has this ID, because a checkout has a path.

- Its data is in the snapshot with the data of the projects. A bot or a workflow must always be read by its `sourceId`, so nothing of My team starts, and the agent that [leads a project](roadmaps.md) does not see it.
- It refuses the requests for who merges, who approves a design, the guarded files, the limit of agents and the default account. These stay in each project.
- Who answers a blocked agent is a row of the table `answering` with `teamId`, for all the projects without a row of their own, also those with their own bots. Nothing copies it, so a change counts at once. `answererOf` in `shared/blocked.ts` is the only rule. A new project gets a row with **You** and the mark `first` (`setFirstAnswerer` in `server/storage/checks.ts`), so that nobody else answers there before the owner chose. The mark says that Ducky wrote the row. `withoutFirst` removes such a row when the project follows My team, and never one that the owner chose, which has no mark. The choice goes through `/api/workflows` and not `/api/team`, because it changes no bot and no workflow. The request has the checkouts that the confirmation named, in `named`. If the Chief of Staff would answer in another one, the server saves nothing, and the page shows the new list.

## What follows

The bots and the workflow of a project that follows stay in their usual tables, with IDs of their own. Nothing that starts an agent knows about My team, so a run and an approved plan keep what they had, and only the next starts use a change. A planned agent keeps its bots and its steps too, but reads the [rules of its reviewers](workflows.md) when it starts, as in every project. `rules` of an effect lets the question say so.

The table `follows` has one record for each checkout that follows (`Following` in `shared/schema/team.ts`). It has a link for each bot of My team, and `ownWorkflow` when the workflow is the project's own. A link says which bot of the project is the one of My team, and:

- `as`: absent while the bot follows, `own` when the project has its version, `left` when the project goes without it. The link stays, so the bot comes back with its ID, its history and its conversations.
- `more`: what the project adds to the instructions. The bot of the project has both texts, because a launch reads only that bot. It stays on the link while the bot does not follow, so nothing is lost when it follows again.
- `held`: why the bot kept its last setup, or is not there yet.

A project differs by whole bot or by whole workflow. This keeps it easy to see what follows. Two projects in the same folder share their bots, so they follow together.

## A new field

The projects that follow only get what these lists name:

- A field of a bot needs a line in the list of keys in `toTeam` and one in `botDifferences`, both in `shared/follow.ts`. Without them, **In all projects** loses the field and the question does not show it.
- A step or a setting of the workflow needs a line in `teamAt` and `placed` in `shared/team.ts`, and in `toTeam` and `workDifferences` in `shared/follow.ts`.

## One computation

`outcomeOf` in `shared/follow.ts` takes every place and a request, and gives every place after it, the effects to show, and `seen`. The page, the server and the demo call it, so the page shows what the server then saves. `shared/edits.ts` has the rules of one edit in its own place, for `/api/team` and for the usual requests.

`POST /api/team` takes every request:

1. The page computes the outcome from its snapshot, shows it, and sends its `seen`. One click is then enough.
2. The server computes it again from its tables. If it needs a confirmation and `seen` is another one, it saves nothing and answers `confirm` with the new effects. So of two different changes at the same time, one wins, and the owner sees what the other one now does.
3. Otherwise it saves and answers `saved`, with the new places. The same request again changes nothing.

A request that only makes something the project's own, or stops, needs no confirmation. Nor does a change of My team that no project follows.

`server/storage/team.ts` writes only the rows that differ, in one transaction on its own connection. Each store gives it the function that writes one record. A failure changes nothing in any project.

## A setup that a project cannot use

Only the server can ask the tools. It checks the tool, the account, the model and the reasoning of each setup that changes, and nothing when no setup does. The computation cannot wait, so `checkSetups` in `server/team.ts` collects what is not known, asks for it, and computes again until nothing is missing. Nothing waits from the last computation to the save.

- A setup that cannot be used does not hold back the others. The bot keeps its last setup in this project. A bot that was never there is not added, and the workflow goes on without it. `held` says why, and the owner confirms once more, because the page could not know it.
- A tool that does not answer refuses the whole change, because Ducky cannot tell the two apart. A bot that already has a `held` keeps it instead, while the request does not change its setup, so one silent tool does not stop every other change. A new setup that a silent tool cannot check still refuses the whole change.
- `update` tries again. The page offers it.

A new bot whose name the project already has waits in the same way, because it has no link yet that the owner could change first. A new name that is taken, or a text that is too long, refuses the whole change. The sentence names the project.

The steps and the rules of a bot that is gone are deleted. Those of a bot that only does not fit its step, or does not review for now, stay in the tables, as in a project that does not follow. `teamAt` leaves out the steps when it reads them.

## The usual requests

`/api/bots`, `/api/workflows` and `/api/limits` still save what does not follow. `wayOf` in `shared/follow.ts` decides, and `notPlain` in `server/team.ts` refuses the rest, also from a page that was open before the project followed. Deleting a bot that is the project's own version of one of My team also changes its link, so `/api/bots` then does what `here` of `/api/team` does.

The [new first names](bots.md) of a project that follows go only through My team, with the edit `rename` of `all`. `wayOf` answers "ask" for this edit, and `toTeam` and `changeHere` refuse one that names the project. It changes only names, and does not rename the open conversations. A name that only a project that follows has counts as taken, or this project would refuse the change.

## The start

- Each bot of My team takes the place of a bot of the same kind, which keeps its ID. The owner chooses which one when there are several. The others stay as the project's own.
- A project whose bots were all deleted can still have "Chief of Staff" for who merges or who answers a blocked agent. The workflow of My team can have a final check, and Ducky would then merge without a choice of the owner. So such a project goes back to **You** for the merge, and loses its own "Chief of Staff" for the answers. Its choice of who approves a design goes back to the default. It keeps the guarded files, because they belong to the repository.
- No project starts by itself after an update of Ducky.

**Use as my team** replaces My team with the bots of a project. The project does not change. If it follows, a bot whose text the owner changed in the form is then its own, and so is a workflow that lost a step. The rows of the bots that are gone are deleted, because My team never had an agent. A project keeps the row of a deleted bot for the names of its agents.

## The end, and an older release

- `stop` deletes only the record. [Removing a project](folders.md) does it too, so a project that comes back does not change by surprise. A checkout that is not in Ducky is never changed.
- An older release opens the same database, because the usual records have no new field. It does not know who follows, so its changes make a difference. Nothing is lost: `standing` shows the difference, and `update` repairs it.
- **Use as my team** of an older release gives new IDs to the bots of My team. The start of the server finds them again by their name (`relinked`), and changes no bot.
