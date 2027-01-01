# Teams

A team holds usual bots of the owner and their workflow. A project can follow one team. One change of the team then changes every project that follows it, after one confirmation, and no other project.

A team is one more place in the tables of the bots, the workflows, the rules, the places of the reviews and the limits. Its `sourceId` is the ID of the team (`teamRef` in `shared/schema/team.ts`): `my-team` for the first one, and `team-` with a UUID for the others. No checkout has such an ID, because a checkout has a path. `isTeamId` tells the two apart, so never compare with `teamId` for that. The table `teams` has the name of each one, and the owners of repositories that chose it last. `proposedTeam` in `shared/team.ts` reads these for a new project.

- Its data is in the snapshot with the data of the projects. A bot or a workflow must always be read by its `sourceId`, so nothing of a team starts, and the agent that [leads a project](roadmaps.md) does not see it.
- It refuses the requests for who merges, who approves a design, the guarded files, the limit of agents and the default account. These stay in each project.
- Who answers a blocked agent is a row of the table `answering` with the ID of the team, for the projects that follow it and have no choice of their own. Nothing copies it, so a change counts at once. `answererOf` in `shared/blocked.ts` is the only rule. A row has three forms:
  - Without a mark, the owner chose it. It stays whatever the team is.
  - With **You** and the mark `first`, nobody chose. A project of another team than the first one then does as its team, and a project without a team is on **You**.
  - Without a row, the project follows the first team and does as it says.

  The row with `first` protects an older release, where every project without a row does as the first team. So `sync` writes it for the projects of the other teams (`withFirst`), and removes it only for the first team (`withoutFirst`). Never leave a project of another team without a row.

  The choice goes through `/api/workflows` and not `/api/team`, because it changes no bot and no workflow. The request has the checkouts that the confirmation named, in `named`. If the Chief of Staff would answer in another one, the server saves nothing, and the page shows the new list.

- Its [harness](launch.md#the-harness) is a row of the table `harnesses` with the ID of the team. Nothing copies it either, so a change counts at once, and `/api/harness` refuses it unless `named` has exactly the projects that change. `stop` writes the harness that the project had as its own row, `follow` removes a row that is the same as the one of the new team, and `remove` deletes the one of the team. The row `my-team` stays, because it also counts for the projects without a team.

## What follows

The bots and the workflow of a project that follows stay in their usual tables, with IDs of their own. Nothing that starts an agent knows about a team, so a run and an approved plan keep what they had, and only the next starts use a change. A planned agent keeps its bots and its steps too, but reads the [rules of its reviewers](workflows.md) when it starts, as in every project. `rules` of an effect lets the question say so.

The tables `follows` and `teamFollows` have one record for each checkout that follows (`Following` in `shared/schema/team.ts`). The first one is only for the first team, because an older release takes each record there for one of its own. A checkout has a row in one of them at most. The record has the team, a link for each bot of the team, and `ownWorkflow` when the workflow is the project's own. A link says which bot of the project is the one of the team, and:

- `as`: absent while the bot follows, `own` when the project has its version, `left` when the project goes without it. The link stays, so the bot comes back with its ID, its history and its conversations.
- `more`: what the project adds to the instructions. The bot of the project has both texts, because a launch reads only that bot. It stays on the link while the bot does not follow, so nothing is lost when it follows again.
- `held`: why the bot kept its last setup, or is not there yet.

A project differs by whole bot or by whole workflow. This keeps it easy to see what follows. Two projects in the same folder share their bots, so they follow together.

## A new field

The projects that follow only get what these lists name:

- A field of a bot needs a line in the list of keys in `toTeam` and one in `botDifferences` in `shared/follow-differences.ts`. Without them, **In all the projects of …** loses the field and the question does not show it.
- A step or a setting of the workflow needs a line in `teamAt` and `placed` in `shared/team.ts`, in `toTeam` in `shared/follow.ts`, and in `workDifferences` in `shared/follow-differences.ts`.

## One computation

`outcomeOf` in `shared/follow.ts` takes every place and a request, and gives every place after it, the effects to show, and `seen`. The page, the server and the demo call it, so the page shows what the server then saves. `follow-sync.ts` gives one project what it follows, `follow-start.ts` starts it or changes its team, and `follow-teams.ts` creates, renames and deletes a team. `shared/edits.ts` has the rules of one edit in its own place, for `/api/team` and for the usual requests.

`POST /api/team` takes every request:

1. The page computes the outcome from its snapshot, shows it, and sends its `seen`. One click is then enough.
2. The server computes it again from its tables. If it needs a confirmation and `seen` is another one, it saves nothing and answers `confirm` with the new effects. So of two different changes at the same time, one wins, and the owner sees what the other one now does.
3. Otherwise it saves and answers `saved`, with the new places. The same request again changes nothing.

Before the question, `teamProblem` in `shared/team-lessons.ts` checks the [lessons of the team](lessons.md#a-lesson-for-the-whole-team): ten in one bot, none of another team, and none of an organization that reaches another owner. The last one looks only at what the save adds, a bot with the lesson or a project, so each step that takes one out is possible after a repository moved. `saving` in `server/team-lessons.ts` reads an owner that is not known, then the computation starts again, as for `checkSetups`. The usual requests go through it too (`notPlain`), because a team that nobody follows is saved there. A copy of a bot never takes the lessons with it. Three places take them out with `lessonsIn`: `originals` in `shared/team.ts` for **Use as a team**, `browser/panels/NewTeam.tsx` and `browser/panels/CopyBot.tsx`. A new way to copy a bot must do it too, or `teamProblem` refuses its save.

A request that only makes something the project's own, or stops, needs no confirmation. Nor does a change of a team that no project follows, a new team, its name or its end.

`server/storage/team.ts` writes only the rows that differ, in one transaction on the connection that the stores share. Each store gives it the function that writes one record. A failure changes nothing in any project.

## A setup that a project cannot use

Only the server can ask the tools. It checks the tool, the account, the model and the reasoning of each setup that changes, and nothing when no setup does. The computation cannot wait, so `checkSetups` in `server/team.ts` collects what is not known, asks for it, and computes again until nothing is missing. Nothing waits from the last computation to the save.

- A setup that cannot be used does not hold back the others. The bot keeps its last setup in this project. A bot that was never there is not added, and the workflow goes on without it. `held` says why, and the owner confirms once more, because the page could not know it.
- A tool that does not answer refuses the whole change, because Ducky cannot tell the two apart. A bot that already has a `held` keeps it instead, while the request does not change its setup, so one silent tool does not stop every other change. A new setup that a silent tool cannot check still refuses the whole change.
- `update` tries again. The page offers it.

A new bot whose name the project already has waits in the same way, because it has no link yet that the owner could change first. A new name that is taken, or a text that is too long, refuses the whole change. The sentence names the project.

The steps and the rules of a bot that is gone are deleted. Those of a bot that only does not fit its step, or does not review for now, stay in the tables, as in a project that does not follow. `teamAt` leaves out the steps when it reads them.

## The usual requests

`/api/bots`, `/api/workflows` and `/api/limits` still save what does not follow. `wayOf` in `shared/follow.ts` decides, and `notPlain` in `server/team.ts` refuses the rest, also from a page that was open before the project followed. Deleting a bot that is the project's own version of one of its team also changes its link, so `/api/bots` then does what `here` of `/api/team` does.

The [new first names](bots.md) of a project that follows go only through its team, with the edit `rename` of `all`. `wayOf` answers "ask" for this edit, and `toTeam` and `changeHere` refuse one that names the project. It changes only names, and does not rename the open conversations. A name that only a project that follows has counts as taken, or this project would refuse the change.

## The start

- Each bot of the team takes the place of a bot of the same kind, which keeps its ID. The owner chooses which one when there are several. The others stay as the project's own.
- A project whose bots were all deleted can still have "Chief of Staff" for who merges or who answers a blocked agent. The workflow of the team can have a final check, and Ducky would then merge without a choice of the owner. So such a project goes back to **You** for the merge, and loses its own "Chief of Staff" for the answers. Its choice of who approves a design goes back to the default. It keeps the guarded files, because they belong to the repository.
- No project starts by itself after an update of Ducky.

`follow` also gives a project another team (`begin` in `shared/follow-start.ts`):

- A bot takes the place of one of its kind, as at the first start, and keeps its ID and its `more`.
- A bot that came from the earlier team and that no new one replaces is deleted. `stay` names the versions of the project that stay, and then only this project has them. A bot without a link is only the project's own, and always stays.
- Without a new setup, a bot would keep the account of the earlier team. So `strict` refuses the whole change instead of writing `held`, for a bot that is there already.
- Who merges goes back to **You** when the new workflow has no final check.
- `teamsOf` puts the earlier team in `seen` too, so a change of either one asks again.

`remove` is refused while a project follows the team. The page offers another team or `stop` first. The rows of the team are then deleted, because a team never had an agent.

**Use as a team** makes a team from the bots of a project, or replaces one. The project does not change. If it follows, a bot whose text the owner changed in the form is then its own, and so is a workflow that lost a step. The rows of the bots that are gone are deleted, because a team never had an agent. A project keeps the row of a deleted bot for the names of its agents.

## The end, and an older release

- `stop` deletes the record, and gives the project the row `first` if it has no choice of its own. [Removing a project](folders.md) deletes only the record, and writes no row in `answering`. `/api/projects` writes `first` when the folder is added again, if no choice is left. So a project that comes back does not change by surprise. A checkout that is not in Ducky is never changed.
- An older release opens the same database, because the usual records have no new field. It does not know who follows, so its changes make a difference. Nothing is lost: `standing` shows the difference, and `update` repairs it.
- An older release sees only the first team. The projects of the others follow nothing there, keep their bots, and are on **You** by their row `first`. If the owner makes one follow My team there, it has a row in both tables. The older release wrote the one of `follows` later, so this one wins.
- **Use as my team** of an older release gives new IDs to the bots of the first team. The start of the server finds them again by their name (`relinked`), and changes no bot.
- `repair` in `server/storage/team.ts` runs at each start, before `relink`. It makes the table `teams` with **My team** at the update, deletes the rows of `teamFollows` that lost to the other table, to a team that is gone or to a project that is gone, and gives each project without a team its row of `answering`. The second time, it changes nothing.
- A restored copy can have a project in another team, whose Chief of Staff answers. `keepTeams` in `server/storage/starts.ts` puts such a project on **You**.
