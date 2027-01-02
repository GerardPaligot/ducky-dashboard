# Use Ducky

Keep the local port private. The live dashboard shows work data and can control local agents. Open it at the exact address <http://127.0.0.1:4179/>, because Ducky refuses other names. The [demo](http://127.0.0.1:4179/?demo) uses synthetic data and simulated actions.

## Install Ducky

Ducky works on macOS, and on Ubuntu 24.04 or later. The [README](../README.md#install-it) lists what it needs. The steps are the same. [On Ubuntu](#on-ubuntu) says what differs there.

1. Download the project, and open a terminal in its folder.
2. Run `npm run setup`. It checks your computer first. If something is missing, it names all of it, says how to get it and changes nothing. Then it installs the latest version that passed its tests, not the files that you downloaded. This takes a few minutes.
3. Open the address that it prints, which is <http://127.0.0.1:4179/> without another setting. Allow access if macOS asks whether `node` can read your folders.
4. On **Overview**, choose **Add a project**, then [the folder](#choose-projects) of one of your repositories.
5. Open a task of the project. Choose **Start** or **New agent**, then **Create a bot**. The form is already filled in. Choose **Create bot**, then **Start Executor**, which has the name of the bot.

Ducky starts with your computer, and [updates itself](#update-ducky) when you ask. Keep the folder, because the next commands work there.

### On Ubuntu

Ducky is a service of your account there. It starts with the computer, also when nobody has signed in, and starts again if it stops by itself. Its agents go on while it restarts.

- **Let it start before you sign in.** This is a setting of your account, and Ubuntu has it off. If setup asks for it, run `loginctl enable-linger`. It lets the services of your account start with the computer. If Ubuntu refuses it, run `sudo loginctl enable-linger <your account>`. Setup never runs either of them. Then run `npm run setup` again.
- **Sign in with the account of Ducky**, also through SSH, before you run setup. With `su` or `sudo`, the services of the account do not answer.
- **Orca** has the command `orca-ide`, because `orca` is often the screen reader of Ubuntu. Setup finds it by itself and never takes the screen reader. If yours is in another place, set `ORCA_CLI_COMMAND` in `.env`.
- **The variables of your shell**, such as `ASANA_ACCESS_TOKEN`, go in the profile of your login shell: `~/.bashrc` with bash, which Ubuntu gives you, or `~/.zshrc` with zsh.
- **The page** says "this computer" and "your Ducky computer" where this guide says "this Mac" and "your Mac".

Some things need a Mac or a window, so the page does not offer them:

- **Copy the path** takes the place of **Open the folder**.
- When Orca runs without a window, the buttons that open an agent in Orca are hidden. A design file has **Copy the path** instead of **Open the file in Orca**.

**Devices** is still in the menu, but the [access from other devices](#use-ducky-from-other-devices) cannot be set up on Ubuntu yet. `npm run remote:setup` says so and changes nothing.

### Repair or remove it

- **Repair**. Run `npm run setup` again. It writes the service again and restarts the same version. It keeps the variables that the service has, and names them. It also writes [the command `ducky`](#use-ducky-from-a-terminal) again. A new value in `.env` replaces the old one. If the restart fails, the old service returns. If a launch or a message is still being sent after 10 minutes, Ducky does not restart and keeps its old service.
- **Try a failed installation again**. When the first installation fails, nothing stays running. Run `npm run setup` again. It takes the latest version that passed its tests.
- **Remove**. Run `npm run setup -- remove`. It stops Ducky and the tunnel, and removes their services and the command `ducky`. Another program with this name stays. Your data stays in `~/.ducky`, with the database, and the command says where. The SSH key of the access from other devices and its line on your server stay too. To forget everything, remove them yourself. `npm run setup` brings Ducky back with its data. On Ubuntu, the services of your account still start with the computer. To change this too, run `loginctl disable-linger`, if no other service of yours needs it.

## Settings in `.env`

Put these in `.env`, then run `npm run setup`. Variables set in the shell win. A variable that you remove from `.env` stays in the service, and setup names it. Give it another value, or remove Ducky and install it again. How many agents run at the same time is not here. You choose it [in the page](#choose-how-many-agents-run-at-the-same-time).

| Variable                | Meaning                                                      |
| ----------------------- | ------------------------------------------------------------ |
| `DUCKY_ORCHESTRATORS`   | `paseo`, `orca` or both, separated by a comma. Default: both |
| `DUCKY_ASANA_WORKSPACE` | Numeric workspace GID. It wins over the choice in the page   |
| `DUCKY_DB`              | Database path. Default: `~/.ducky/projects.sqlite`           |
| `DUCKY_PORT`            | Local port. Default: 4179                                    |
| `DUCKY_PUBLIC_ORIGIN`   | Public address for paired devices. Turns their access on     |
| `ORCA_CLI_COMMAND`      | Orca's command, if it has another name or path               |

### What Ducky keeps in `settings.json`

`~/.ducky/settings.json` holds what is yours and not part of the project: the [Asana workspace](#choose-the-asana-workspace), [how Ducky reads Asana](#connect-asana), the [repository of the updates](#change-where-the-updates-come-from), your [other computers](#run-agents-on-another-computer) and the values of the [access from other devices](#use-ducky-from-other-devices). Ducky writes it when you choose them, so you do not have to edit it. An update never changes it. Only your Mac account can read it. With `DUCKY_DB`, it is in the folder of that database.

Without this file, Ducky uses its defaults. For Asana, that is the public command. A Ducky that you installed before `npm run setup` existed returns to the launcher of that time. If Ducky cannot read it, it says so and changes nothing in it. Correct it or remove it.

Beside the database, `projects-relay.json` holds the address of your [relay](#reach-your-computers-through-a-relay), the key of this Ducky, and the paired computers with their keys. Only your account can read it. If Ducky cannot read this file, the relay is off, everything else works, and nothing overwrites it. Correct it, or move it away and restart Ducky. You then need the new line for the relay, and pair each computer again.

## Connect your tools

- **Paseo**. Install the `paseo` CLI and start the local daemon.
- **Orca**. Install the `orca` CLI and start the Orca app. Set `ORCA_CLI_COMMAND` if the command has another name or path. Ducky reads and drives the Orca of your Mac, and the Orca of each computer that you turn on in [Computers](#run-agents-on-another-computer). It uses no SSH host of Orca.
- **Both**. Configure at least one [tool](#choose-a-tool), such as Claude or Codex, on your approved account. The bots need no plugin. To give them the skills of one that you use, see [Choose how the bots work](#choose-how-the-bots-work).
- **Asana**, only if your tasks are there. See [Connect Asana](#connect-asana).
- **GitHub**. Check `gh auth status`, and `git remote get-url origin` in the folder of the project. Use a GitHub.com origin and an account with repository access. The same account reads the issues of the projects that use GitHub Issues.

### Connect Asana

Ducky reads Asana with the public command `asana-cli`.

1. Run `npm install --global @asana-api/cli`.
2. Create a personal access token in the developer console of Asana.
3. Put it in the profile of your shell, such as `~/.zshrc`: `export ASANA_ACCESS_TOKEN=…`. If your Asana config names another variable, set that one. Its name must start with `ASANA_`.

Ducky asks your login shell for the variables that start with `ASANA_`, and keeps them in memory only. After you change the token, Ducky reads it again by itself when a sign-in fails, at most once a minute. With several workspaces, Ducky can ask you [which one to read](#choose-the-asana-workspace).

**This token can write and delete in Asana, without a confirmation.** Know this before you use it:

- Ducky only reads Asana. Its prompts tell the agents to only read too, unless you ask for a change. These prompts are the only protection.
- Every program that you start from that shell can read the token.
- Ducky never gives it to an agent. An agent has it only if its tool passes on the variables of your shell. This is not checked for Paseo and Orca.

If you have your own launcher for Asana, such as one that asks before a change, Ducky can use it instead:

```sh
npm run setup -- launcher asana ~/path/to/launcher skill-name
npm run setup -- launcher asana public   # returns to the public command
```

The launcher gets the same arguments as `asana-cli`. The agents get the name of its skill in their prompts, so that no prompt goes around it. Ducky then uses only this launcher. If it fails, the page says so, and Ducky never tries the public command.

An installation from before this setting keeps the launcher of the skill `asana-cli`, in `~/.agents/skills/asana-cli`. The first start saves it, so you have nothing to do.

## Choose orchestrators

Ducky uses both Paseo and Orca by default. A tool whose CLI is not installed is skipped. A tool that is installed but not running shows its own notice, and the other keeps working. [Your projects stay](#when-a-tool-does-not-answer). Ducky then refuses to reuse an agent, because the silent tool may be working in the same checkout. Set `DUCKY_ORCHESTRATORS=paseo` or `DUCKY_ORCHESTRATORS=orca` to use one only. To use one only in a single project, [change its services](#change-the-services).

Both tools show up in the same projects and workspaces, which Ducky identifies by their Git checkout path. When a project is known to both, the launch forms have an **Orchestrator** choice. If the chosen tool stops answering, the form keeps your choice and waits until it returns or you choose another tool. **Agents** in the sidebar holds the **Default orchestrator**, which starts as Paseo and is stored in this browser. Each bot has its own orchestrator.

Orca agents lack some features.

| Feature                     | With Orca                                                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stop                        | Not available. Stop the agent in Orca.                                                                                                                                       |
| Link from the first request | Not available. Ducky reads only Paseo's local database.                                                                                                                      |
| Reuse                       | Chat agents only. Terminal agents cannot receive a message.                                                                                                                  |
| Account of an agent         | Not reported. Ducky shows the one it last confirmed.                                                                                                                         |
| Open                        | **Open in Orca** opens the agent's workspace, not the exact agent. For an agent of [another computer](#open-an-agent-of-another-computer), it shows the conversation itself. |

Orca has no agent labels. Ducky recognizes its own Orca launches by their `ducky/` branch.

## Choose a tool

A bot can run in every tool that Paseo or Orca can start with a chat. The field **Provider** lists the tools that the chosen orchestrator has now. Ducky has no list of its own, so a tool that you install or turn on there is in the field at the next read, at most a minute later.

Ducky needs four things from a tool, through Paseo or Orca:

- start a conversation,
- know when its turn ends,
- read its answer,
- send it another message.

The rest can stay unknown:

- **The accounts.** If Orca does not list the accounts of a tool, Ducky uses the active one and says so.
- **The models.** Without a list of models, the agent starts with the default model of the tool.
- **The use of the account.** **Settings** then says **Unknown**, and [nothing waits for this account](#wait-for-an-account-that-is-almost-used).
- **The cost.** Ducky can only read the records of Claude, Codex and Antigravity. The cost of another tool is [**Unknown**](#when-something-is-missing), and a total with it is not complete.

Each tool can do every use of a bot. If you chose [a plugin for the bots](#choose-how-the-bots-work), only Claude and Codex start with it. The others get Ducky's instructions.

A tool that cannot start is off in the field, with the reason below it. For example, Orca can only open some tools in a terminal, and Ducky cannot read an answer there. Ducky learns this when Orca refuses a start or opens a terminal. In the second case, the task says that Orca opened a terminal. Look at the agent there. Ducky never starts a second one for it. After you changed something there, such as an update of the tool, select **Check again** below the reason.

### When a tool is missing

You can remove a tool from Orca or Paseo while a bot still uses it. A start by a click is then refused, with the reason. What Ducky starts by itself waits: the planned agents, the workflows and the plans. It takes no place from the others, and this time does not count in its 14 days.

[**Needs you**](#see-what-needs-you) then has one card for each tool, with the reason **Tool missing**. Open it to see what waits. Install the tool or turn it on, then select **Check again**. The work goes on by itself. Ducky never takes another tool by itself. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants), with **Sample Old**.

On [another computer](#run-agents-on-another-computer), a card can also say **Account missing**, once for each account. It names the account that the bot has on your Mac. Sign in to this account there, then select **Check again**, or [allow another one](#which-account-an-agent-uses-there).

If Paseo or Orca does not answer, Ducky does not know which tools it has, and does not say that one is missing.

## Choose an account

When the chosen tool has several accounts for the chosen provider, the forms of **New agent** and **Start an agent** show an **Account** field under **Details**. It lists the accounts of the provider, with the names they have in that tool. Ducky reads them each time, and stores only the ID of an account. If you [allow another account](#which-account-an-agent-uses-there) for a computer, it also stores a hash of the email and the organization of both, to notice when one becomes another person.

- **Set as project default** keeps the account for this checkout, tool and provider. It is stored on the Mac, so every device starts with it. Links to the same checkout share it.
- Without a default, choose an account before you launch. If the default account was removed or signed out, **Details** opens by itself, says so and waits for your choice.
- **With Paseo**, an account is a provider with its own ID, such as `claude-personal`. The agent starts with it, and Orca is not affected.
- **With Orca**, one account is active for each provider. Ducky selects yours, checks it, starts the agent, then checks again. It does not switch back, so the next agents that you start in Orca by hand use it too. Orca can also ask about Claude terminals that are already running, or move them, as set in its own settings. Launches that need different accounts wait for each other.

If Ducky cannot check one Paseo provider, the form lists it as **Could not be checked** and you can choose another account. If Ducky cannot read any account, or Orca does not confirm the selection, nothing starts and the form gives the reason. **Try again** opens the same form. If Orca did not answer a launch or a message, that agent may still be starting. For five minutes, Ducky then refuses to switch the account of that provider.

The panel of an agent shows its account. Paseo reports it. Orca does not, so Ducky shows the account it last confirmed when it sent work to that agent. **Account unknown** means that you started the agent in Orca by hand, or that the account changed while the agent was starting. A reused agent keeps its account. For an Orca agent, Ducky selects that account again before it sends the message. If the account is unknown, Ducky cannot do that, and the form warns that Orca may use its active account. If the agent or its checkout changed while the message waited for another launch, Ducky sends nothing.

Paseo does not tell whether a Codex account is signed out, and neither does Orca for the Codex accounts it manages. The launch then fails in the tool.

## Choose projects

A project is in Ducky because you added its folder. Paseo and Orca keep their own projects, and an agent needs the folder in one of them. **Projects** has [a card for each one](#find-a-project). A project that is only in Paseo or Orca is not in it, and Ducky does not show its agents.

1. Open [Projects](http://127.0.0.1:4179/#projects) and choose **Add project**. This works in the same way on your Mac and on a paired device.
2. Choose the folder. The list starts in the folder that holds most of your projects, or in your home folder.
   - Select a folder to open it, or go back up, to your home folder at most. Type to filter the folders on screen.
   - Select a folder marked **Git repository** to choose it. A folder inside a repository or a worktree works too: Ducky then uses the main checkout and says so.
   - The list shows only the names of folders. It never shows files or hidden folders, and a link that leads outside your home folder is not there.
   - On your Mac, you can also enter a path, which can be outside your home folder. A paired device cannot.
   - The folder must be in a Git repository. Ducky says what to do about any other folder, and changes nothing. A repository without an origin, or with one that is not on GitHub, works too: its project [has no code service](#use-a-project-without-github).
   - If macOS does not let Ducky read a folder, allow it on your Mac in **System Settings**, under **Privacy & Security**, then **Files and Folders**. The other folders still work.
3. Check the summary. Under **Services**, it has one line for each [service of the project](#choose-the-services-of-a-project). Choose **Change** on a line to choose something else.
   - **Agents**. If Paseo or Orca already has the folder, Ducky uses it and adds the folder to no other tool. If none has it, Ducky adds it to your default orchestrator, or to the other one when the default is not available. Under **Change**, you can take Paseo, Orca or both. Paseo projects need unique names, because Paseo reports only the project name of a workspace. Ducky does not add a second project with the same name there. With **None**, the project [starts no agent](#without-an-agent-tool).
   - **Tasks**. Ducky suggests what most of your other projects of the same GitHub owner use. Without such a project, it suggests GitHub Issues, and **None** without a GitHub origin. With **None**, you [write the work yourself](#write-the-work-yourself). You can also choose **Choose later**, then **Choose tasks** later on its card.
     - **Asana**. Search projects by name or paste an Asana project or task ID or URL. Select the result labeled **Project** or **Parent task**. A link containing both a project and a task selects the task. If Ducky asks for the workspace, [choose it](#choose-the-asana-workspace) first.
     - **GitHub Issues**. The tasks are the issues of the project's own repository. Turn Issues on in the repository's settings on GitHub first. Everyone who can see the repository can read its issues, so keep private notes out of the issues of a public one.
   - **Code**. It is GitHub, with the repository of the origin of the folder, or **None**. Without a GitHub origin, **None** is the only choice, and the form says what this changes.
   - **Workspace**. It is the main checkout. Ducky asks for another one only when the main checkout already has other tasks. Under **Change**, you can also use an existing workspace. **Create worktree** creates a visible worktree from `origin/HEAD` with the chosen tool, which may run the setup commands of the repository. Check them first.
   - **Bots**. This line is there when [a team](#set-up-your-team-once) has bots. With **Follow My team**, or the name of another team, the project gets its bots and each later change of them. With **No team**, or **No bots for now** if you have only one team, the project follows nothing. Ducky first checks whose repository it is, and [chooses one of them](#add-a-project-with-your-team).
4. Choose **Add**. Ducky starts no agent, and edits no file of the project, Asana or GitHub. If one tool fails, the form says which one and keeps your choices. **Try again** asks only for what is missing.
5. To link more tasks to a project, choose **Add project** and its folder again. The form shows the tasks that are already linked.
6. Select the project. Its page has [six tabs](#find-your-way-in-a-project). Choose [**Board**](#open-the-board) to see agents in its workspace and pull requests linked to its tasks. The **Tasks** or **Subtasks** tab shows the hierarchy under the linked project or parent task, or the issues of the repository with their sub-issues. In Asana, Ducky skips section headings and work in the **Meta** section.
7. Use **All** to see open and completed work together. Use the chevrons to collapse or expand subtasks. **Open** and **Completed** show matching tasks with their parent names, even when the parent has a different status. Select a task to see [where it is and what it needs](#see-where-a-task-is).

Ducky checks for links among the 50 latest open PRs in that repository. Asana tasks refresh after five minutes, PRs after one minute, and issues after one minute while the page of the project is open. Both take longer with [few requests left](#when-few-github-requests-are-left). Opening a task checks up to four additional PR links. Choose **Open Asana** or **Open GitHub** to read the description.

For GitHub Issues, Ducky reads the 200 latest open issues and the 50 closed issues that changed last. A notice appears when there are more open issues. The address of an issue that is not in these lists still opens its details. An issue opened by someone else shows its author. Read it before you give it to an agent, because anyone can write in a public repository.

An open task says **Ready** or **Blocked by 1 task** in the lists, in its panel and under **Open tasks** on the [board](#open-the-board). Ducky reads this from the dependencies in Asana or GitHub, not from the description. **Ready** means that nothing open blocks the task, no agent is working on it, Ducky knows no open PR for it or from its agents, and no [result](#complete-a-task-that-needs-no-pull-request) of it waits. The line **Linked tasks** has the tasks that block it and the tasks that wait for it. A blocking task that Ducky cannot read still counts, and this line says so. The task also says **Conflicts** when one of its open pull requests has conflicts, and **Fixing conflicts** while an agent [solves them](#fix-the-conflicts-of-a-pull-request). While the author works on the [findings of a review](#send-the-findings-of-a-review-to-the-author), it says **Fixing the findings**. The label **Overlaps 1 task** means that its changes [conflict with another task in progress](#see-which-tasks-conflict-with-each-other). A blocked task can be started like any other. If Ducky cannot read the dependencies, or cannot tell if work has started, for example because it cannot check a linked PR, it does not say **Ready**.

**Up next** on the home page, **Overview**, suggests the tasks to start first, from your linked projects. It takes the open Asana tasks that are assigned to you, and the open issues that you opened or that are assigned to you. A task is there when it is **Ready** and has no open subtask, not even one that belongs to someone else. Subtasks in the **Meta** section do not count. The earliest due date comes first, then the task that unblocks the most open tasks, then the order of the task list of its project. Each one gives its reason, for example **Overdue by 2 days · Unblocks 1 task**. Select it to start an agent. When Ducky could not check everything, the section says that it may be incomplete.

**Agents** shows who works on each task, with the picture and the name of the bot, and [what it still needs](#know-what-an-agent-still-needs). An agent without a bot has the logo of its tool, and what it does or its title. A dashed circle is an agent that you [planned for later](#plan-an-agent-for-later), and the line below says what it waits for. The agents that need you come first, then those that work, then the planned ones. The [Chief of Staff](#talk-to-the-chief-of-staff-about-a-task) is one of them while it works on the task or asks you something about it. A row shows at most three, then how many it leaves out. Select this number to see all of them. The finished agents are only counted, unless the task has no other one. **No agent** means that nobody works on the task and nobody is planned. An agent that only has the same name as the task is not there.

Ducky stores the list of projects and their links in `~/.ducky/projects.sqlite`. The first start after an upgrade copies an older database to `projects.sqlite.before-orca`, then replaces Paseo ids with checkout paths. The first start with GitHub Issues copies it to `projects.sqlite.before-github` and keeps every project on Asana. The first start with [kinds of bots](#after-the-update-that-brought-the-kinds) copies it to `projects.sqlite.before-kinds`. An older Ducky cannot read the new database, so restore that copy if you go back. Override the path with `DUCKY_DB` or change the loopback port with `DUCKY_PORT`. Removing a project keeps its links. If its repository is renamed or its workspace is archived, link the same tasks again to restore it. Each Asana project, parent task or repository's issues can have one workspace per project, and each workspace can have one link.

Try the [sample project](http://127.0.0.1:4179/?demo#projects/browser), or the one that uses [GitHub Issues](http://127.0.0.1:4179/?demo#projects/notes). To try a parent task, choose **Add project** in the [demo](http://127.0.0.1:4179/?demo#projects), then **android**. Under **Tasks**, select **Asana** and enter `9001`. Then choose **Change** under **Workspace**, select **Use existing workspace** and choose **Privacy**. To try a folder that no agent tool has, choose **garden**. The demo also has a repository with two projects, a folder without tasks and one that no agent tool has. Demo choices reset on reload.

### Choose the Asana workspace

Ducky reads one Asana workspace. It finds it by itself when your account has only one, or when all the Asana lists in Ducky are in the same one. Otherwise, the form of a project has the choice **Asana workspace**, above the search. Nothing is searched before you choose.

You can change the choice until a project uses Asana. After that, it is fixed. `DUCKY_ASANA_WORKSPACE` in `.env` wins over it, and the form then does not ask.

### Find a project

**Projects** has one card for each linked project. It shows the first letter or digit of the name, the name, and where its tasks are: **GitHub**, **Asana**, or **This Mac** when it has no task list. Select the card to open the project. The color of the letter never changes, and has no meaning. Two projects of one repository have two cards. When two cards have the same name, they also show their repository.

- A folder that you added without tasks comes after the projects. Its card has a dashed border. Select it to choose the tasks.
- When something is wrong, a short line takes the place of **GitHub** or **Asana**, for example **No answer for now**. Open the project to read the whole reason. For a folder without tasks, open the menu **⋯** of its card. When a project is not available, **Choose tasks** in this menu links its tasks again.
- When no agent tool has the folder any more, the card says **No agent tool has it**. Choose **⋯**, then **Add it again**.

Select the star on a card, or beside the name of a project on its page, to keep that project close. It is then under **Starred** in the sidebar, on all your devices, and its card comes first in **Projects**.

To take a project out of Ducky, choose **⋯** on its card, then **Remove from Ducky**, and confirm. This removes its folder, so all the projects of the folder leave. The confirmation names them. Their running agents continue, but Ducky does not show them any more. Their planned agents and workflows do not start any more. The folder, Paseo, Orca and GitHub do not change. Add the folder again to get its links, bots, workflow and history back, but not its stars. It does not [follow its team](#set-up-your-team-once) any more, until you choose one again. Ducky then stops reading the services that no other project uses.

## Choose the services of a project

A project says which services it uses, and Ducky reads only those. Each one is optional. Only a Git folder is needed. Two projects with the same repository or task list share one read.

| Service    | What it can be                               | Can be paused |
| ---------- | -------------------------------------------- | ------------- |
| **Agents** | Paseo, Orca, both, or none                   | No            |
| **Tasks**  | GitHub Issues, Asana, your own list, or none | Yes           |
| **Code**   | GitHub, from the folder's origin, or none    | Yes           |

### See how the services are

The page of a project has its services at the right. Each one says when Ducky read it. If it has a problem, it says what is wrong and what to do. On a phone, or in a narrow window, one line above the tabs says for example **3 services, 1 problem**. Select it to open the list.

**Sources** in the sidebar has the services that at least one project uses. If a service has a problem, the names of the projects that have it are below. The problem changes nothing in the other projects.

### Change the services

1. Choose **⋯** on the card of the project, then **Services**. On the page of the project, choose **Change services**.
2. Choose **Change** on a line.
3. Choose **Save**. Ducky checks everything first. If something cannot be used, the form says why and nothing is saved.

This works from your Mac and from a paired device. Only the computer of Ducky can choose [your own list](#use-your-own-task-list), on its page or [with the command](#set-up-ducky-from-a-terminal), and never a paired device.

- **Another task list.** The bots, the workflow, the conversations, the history, and the worktrees stay. An agent that worked on a task of the old list stays on the page, with the link to its task. The list cannot change while a plan, a planned agent, a design, or a workflow of the project still needs it. The form names what must end first. Work that [you wrote yourself](#write-the-work-yourself) needs no list, so it goes on.
- **An agent tool that you add.** Ducky adds the folder to this tool.
- **An agent tool that you remove.** Its agents stay on the page until they end, and nothing new starts there. A bot or a planned agent that uses this tool says so and waits until you choose another one. If the project works in the main checkout, Ducky opens it in the tool that stays. If it works in a worktree, a tool cannot leave while it is the only one that has this worktree.
- **Code.** The work in progress ends in the way that it started, and only the next work changes. You cannot choose **None** while a plan, a planned agent, a design or a workflow of the project still needs its pull request. The form names what must end first. An agent without a workflow keeps its commits in its worktree. To open its pull request, choose **GitHub** again. **Code** is one choice for the whole folder, so its other projects change too.

### Use your own task list

Your tasks can be anywhere: in a file, in another service, or in a program of yours. You give Ducky one command that lists them. A second command can mark a task as done. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/kites), which runs no command.

1. In **Add project** or in the [services of the project](#change-the-services), open **Tasks** and choose **My own list**. This works only on the computer of Ducky, never on a paired device.
2. Give the list a name. In **List the tasks**, write the command. In **Mark as done**, write the second one, or leave it empty.
3. Say who can write in the list. With **Other people too**, you [read each text and confirm it](#a-task-from-outside) before an agent gets it.
4. Read the commands and tick the box. They run on this computer with your rights, also when you are not there. After each change of a command, tick it again.
5. Choose **Try it**. Ducky runs the first command once and shows the number of tasks, the first five, and each line that it does not understand. It saves nothing.
6. Choose **Save**, or **Add** for a new project.

#### Write the commands

**With a bot.** Choose **Copy a text for a bot that writes them**, and give the text to a bot. It has all the rules below. Read what the bot wrote before you use it.

**With an example.** Two programs are in the folder [`docs/examples`](examples): `markdown-list.mjs` for a list in a Markdown file, and `github-issues.sh` for the issues with a label. If a repository has an example, read it and copy it yourself. Ducky never takes commands from a repository. For example, after you copied the first one to `~/bin`:

```sh
node ~/bin/markdown-list.mjs ~/lists/work.md list
node ~/bin/markdown-list.mjs ~/lists/work.md done "$1"
```

The first command prints one JSON object on each line, and nothing else:

```json
{
  "id": "12",
  "title": "Fix the total",
  "text": "The total is wrong.",
  "state": "open",
  "url": "https://example.com/12",
  "labels": ["bug"],
  "assignee": "Sam",
  "blockedBy": ["9"],
  "changedAt": "2026-01-31T09:00:00Z"
}
```

| Field       | What it is                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | Needed, and always the same for one task. Letters, numbers and `- _ . / # :`, at most 128. It cannot start with `-`, `.` or `/`       |
| `title`     | Needed. One line of at most 500 characters                                                                                            |
| `text`      | At most 19,000 characters                                                                                                             |
| `state`     | `open` or `done`. Without it, the task is open                                                                                        |
| `url`       | Begins with `https://` or `http://`                                                                                                   |
| `labels`    | At most 20 texts                                                                                                                      |
| `assignee`  | A name                                                                                                                                |
| `blockedBy` | The IDs of the tasks that must be done first, or `[]`. Without it, Ducky does not know what blocks the task, so it is never **Ready** |
| `changedAt` | A date with a time zone, such as `2026-01-31T09:00:00Z`                                                                               |

- Both commands run with `/bin/sh` in your home folder. They have 20 seconds. Then Ducky stops them and all that they started.
- The list has at most 1,000 tasks and 2 MB.
- Keep a done task in the list as `done` while a `blockedBy` names it, or leave it out of `blockedBy`. If a blocker is not in the list, Ducky does not know if it is done, and the task is not **Ready**.
- The exit code 0 means that it worked. After another one, Ducky shows the last line that the command wrote to stderr. Never write a secret there.
- `$1` is the ID of the task. Write it as `"$1"`.
- Ducky gives the commands none of its keys and few variables. A program that needs a token reads it itself.
- **Keep the program outside every project.** Ducky refuses a command that names a file of a project, because a bot or a pull request can change it. Ducky cannot see which files your program opens itself.

#### When Ducky reads the list

Ducky runs the first command every 5 minutes at most, also after a failure. **Refresh** on the computer of Ducky runs it at once. If it fails, the last list stays, with its age and the reason. A line that Ducky does not understand is skipped, and the services of the project say its number. A task that leaves your list is not done for Ducky.

An agent cannot read your list, so it gets the text of the task with its instructions.

#### Mark a task as done

When the work on a task is over, Ducky runs the second command for it, once. This is after the merge of its workflow, after you complete its result, or after you choose **Mark as done** on the task. It waits while other work is on the task. A pull request that only names the task starts nothing.

Before that, Ducky looks in its last list, which can be 5 minutes old. If the task is done there, nothing runs. If you closed the task after that list, the command still runs. If the task is not there and a line was not understood, Ducky waits. If the command does not work, the task is in **Needs you**:

- **Mark as done failed**, with the reason. Choose **Try again**, or close the task in your list and choose **I closed it**.
- **Ducky does not know if Mark as done worked**, for example after 20 seconds without an end. Look at the task first. **Try again** asks you before it runs the command once more.
- **Close the task in your list**, when you gave no second command.

Ducky never runs the command again by itself. When your list says that the task is done, the item goes away. A paired device shows these items without the buttons.

After you [restore the database](#restore-the-database) or return to an older version, Ducky runs no command until you confirm them again in the services of the project.

### Use a project without GitHub

A folder that is not on GitHub works like any other project, until its last step. The bots write the code, review it, fix it and check it, and you get a finished branch on this Mac. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/clock), which has only a Git folder and an agent tool.

For example, you have a folder `clock` with a small web page. It was never pushed.

1. Choose **Add project**, then the folder `clock`. **Code** and **Tasks** are **None** already. Choose **Add**.
2. In the **Team** tab, create a bot that writes the code and one that reviews it. A **Chief of Staff** is needed only for the final check. In the **Workflow** tab, open **Review** and choose who reviews, open **Final check** and choose the Chief of Staff, then turn the workflow on.
3. In the **Overview** tab, choose **New work**. Write a title, such as "Show the time in two cities", and what the agent must do. Choose **Start**.
4. The bot commits its work in a worktree of its own. The reviewers read it, their findings are fixed, and the Chief of Staff checks the result. All of this [happens in Ducky](#review-in-ducky-before-the-pull-request).
5. You get one notification, and the task is in **Needs you** as **Finished on this Mac**. It has the name of the branch, its last commit, the files that changed and the answer of the final check.
6. On your Mac, choose **Open the folder** to try the work, or choose **Copy the branch name** on any device. Then merge the branch yourself, for example with `git merge` in the main checkout.
7. Within a minute, Ducky sees that the default branch of your folder contains the work, and the task is done. After another kind of merge, such as a squash, choose **Done** yourself. **Done** changes no file and no branch.

What is different from a project on GitHub:

- **Nobody pushes.** This is also true when the folder has an origin somewhere else. The prompts of the agents forbid it.
- **The default branch** of your folder is the one of its origin, `main` or `master`. If it has none of them, it is the branch that was in use when you chose **None** for **Code**.
- **A new worktree** starts from this default branch. If the folder has an origin that answers, it starts from the default branch there, unless yours already has all of it, or the two have no commit in common.
- **There is no CI.** The bot that writes the code runs the checks of the project before it commits. The task says **No CI**, and never that CI passed.
- **Ducky never merges**, and does not fix conflicts with the default branch.
- **There is no pull request**, so the tab **Code** has only the worktrees. The tab **Results** has a [chart of the finished tasks](#see-how-the-work-of-a-project-goes) of each day, the steps, the Chief of Staff and the costs, but not what counts merges and comments. A task has a mark in the chart when you say in **Caused by** of another task that it caused the problem. The agent that [learns from the reviews](#learn-from-the-reviews) and the [Gardener](#let-a-gardener-find-what-to-clean) are not there either.
- **A worktree is safe to remove** only when the default branch contains its work. After a squash, Ducky cannot tell, so the worktree stays in **Needs a look**.

GitHub Issues needs GitHub for the code. The tasks can be in Asana, or you [write the work yourself](#write-the-work-yourself). For a task in Asana, **Done** ends the work in Ducky, and you complete the task there.

If you push the folder to GitHub later, choose **GitHub** for **Code** in [its services](#change-the-services).

### Write the work yourself

Without a task list, **New work** in the **Overview** tab takes the place of a task. You write a title and a text, and choose the bot in the same form.

- This text is the goal of the work. The agents of the review, of the fixes and of the final check read it too. It does not change after the start. To say more, send a message to the agent, or start another work.
- The work has the same card and the same panel as a task, with its agents, its workflow and its result. It is under **Work** until it is done.
- With GitHub for the code, the work ends in a pull request as usual. Its merge ends the work when a workflow follows it. Without a workflow, choose **Done** after the merge.
- Ducky is not a task list. It keeps this text for one piece of work, not a list of ideas. To know if an idea is worth it, choose [**Evaluate an idea**](#evaluate-an-idea-before-you-build-it). The [Assistant](#start-with-an-assistant) writes the text of an idea in the conversation, and you copy it into **New work**.
- A [plan of the Chief of Staff](#let-a-chief-of-staff-propose-a-plan) needs tasks, so its conversation is not there. The Chief of Staff can still do the final check.
- When you choose a task list later, the work in progress goes on until it is done.

### Without an agent tool

You can read the tasks and the pull requests of the project. Everything that starts an agent is off, and says why. **Open Services** beside the reason leads to the choice of an agent tool.

### Pause a service

Choose **Pause** beside **Tasks** or **Code** on the page of the project, and **Turn on** to end the pause. While a service is paused, Ducky does not read it for this project, shows the last data with its age, and sends no notification about it. What changed during the pause is new at the first read after it, so its notifications can come then. The last data also stays in the database of Ducky and in its [daily copies](#restore-the-database) until the pause ends.

- **Tasks.** Plans, planned agents and designs wait, and you cannot start an agent on a task. The check of a [result](#complete-a-task-that-needs-no-pull-request), the messages to its agent and the end of the task wait too. In a workflow, the agent at work goes on, but the next bot starts only after the pause. The task says why.
- **Code.** Workflows, plans, planned agents, designs, merges and the end of a task without a pull request wait and say why.

A design that waits gets no approval of the Chief of Staff and no message, and no bot starts to build it by itself. What waits goes on by itself when you turn the service on again, except a merge that you asked for. The time of the pause does not count in the 14 days of a workflow or of a planned agent. These days start again after it.

When another project uses the same repository or list and did not pause it, Ducky still reads it for that project.

### Name the branches as the project asks

A bot works on a branch such as `ducky/<ID>`. On this Mac, the branch keeps this name. On the code service, it can have the name that your project asks for. Write the rule in the `AGENTS.md`, `CLAUDE.md` or `CONTRIBUTING.md` of the repository:

```md
Name each branch `<type>/<author>/<feature>`, such as `fix/alex/input-focus`.
```

Just before its first push, the bot chooses a name that follows the rule, and Ducky checks it. Without a rule, the branch keeps the name `ducky/<ID>` there too.

Ducky refuses a name that:

- exists already on the code service, or that another task has,
- is the one of a long-lived branch, such as `main` or `release`,
- begins with `ducky/`, or has a sign that a command could read in another way,
- has a secret, or the title of a private task. The ID of the task is fine if your rule asks for it,
- has the name of one of your bots as its author, or a part that is only `claude` or `codex`.

The bot can then choose another name once. If Ducky refuses that one too, the branch keeps its usual name, and the pull request says why in **Pull requests** of its task. The details of a pull request, an agent and a worktree show both names.

Do not rename the branch of an open pull request on GitHub, because GitHub then closes the pull request.

A branch that a bot already pushed keeps its name there, also without a rule or with another name than the usual one. Its pull request opens from that branch, and Ducky makes no second one. This does not count for a long-lived branch, for the branch of another task or for one with commits that the work does not have. It also does not count for another name that begins with `ducky/`, that is too long or that has a sign that a command could read in another way. Ducky keeps any other branch whose name the bot itself sends, whoever made it, if all its commits are in the work. If the bot pushed only its first commits under one name and then sends Ducky another one, the pull request opens from the second one. A workflow or a planned agent from before the update also opens its pull request with the usual name, because its message has no rule about names.

### After the update that brought the services

Each project keeps its agent tools, tasks, and repository. Pull requests of a repository that no project uses are not in Ducky any more.

## See what needs you

**Needs you**, on the right of every page, shows what waits for you in all your projects. The number next to its title counts each item once.

- There is one group for each project: first the ones with a star, then the others by name. A project where nothing needs you has no group. The page of a project can show more than its group, because Ducky [reads all of a project only while its page is open](#what-ducky-reads-and-when).
- Each item gives its reason, its title and, if Ducky knows it, since when it waits.
- A group shows five items at most. **Show all** opens [the board](#open-the-board) of the project, which has all of them.
- An item that belongs to several projects is there once, in a group that names them. The group has its own number. If a project also has items of its own, its group says how many more it shares.
- Select an item to open it in its project. When you close it, you stay in that project. The Back button of the browser returns to the page where you were. The panel only opens items. You merge, answer and approve in what it opens.
- When nothing needs you, the panel says so. When Ducky cannot read something, the panel keeps the last items that it knows and names the projects that may be incomplete.

The button with the number, at the top right, hides the panel and shows it again. Each browser remembers your choice. In a small window or on a phone, the same button opens the panel over the page.

**Not in a project** is the last group. It is closed at first, and its number is not in the number of the panel. It has the agents, the pull requests and the other items that need you and belong to no project, or that Ducky cannot link to one. An agent that waits for a permission is the exception: it is always visible, and it counts.

To see the same items on the page of a project, open **Projects** and choose the project. Its page opens on the tab **Overview**, which starts with **Needs you**. The list shows at most five items, and **Show all** opens the board. When nothing needs you there, the page says so in one line.

The rules that an agent [proposes from the reviews](#learn-from-the-reviews) are in both places, until you decided about each one and applied them, and also when that agent stopped. So is a [main branch that is broken or was not tested](#repair-the-main-branch). Select the rules to open [the panel where you decide](#decide-about-each-rule).

The [principles and goals](#principles-and-goals) of a project are in both places too: while proposals or questions wait for you, until you apply or close them, and when their agent stopped.

So are the [cleanups](#decide-about-each-cleanup) that a Gardener found, until you decided about each one, and a look of it that stopped. Select the line to open the panel **Cleanups**.

A [tool that is missing](#when-a-tool-is-missing) is there once for each project where work waits for it. If several projects wait for the same one, their shared group has it.

A pull request that waits for your review is in **Reviews** and in **Needs you**, under its project, also when nothing of the project is at work.

You also find these in other places:

- An agent with work that is not on GitHub is in [**Worktrees**](#find-forgotten-work-and-clean-up-worktrees), and its row says what is missing. During the first seven days, it is under **In use**, which is closed at first.
- An agent that waits for you or that you did not read is under **Agents** on the home page, **Overview**. This list has six agents, and those that run come first. For the others, use the search.
- A pull request is in **Pull requests**. One that waits for your review is also in **Reviews**.
- A planned agent is on the home page, under **Planned agents**.
- A workflow whose project is unavailable, or that you removed from Ducky, is at the top of **Projects**.

A [notification](#turn-on-notifications) about one item opens it. One about several items opens the home page.

### What a click shows

The page shows what you did at once, and you can go on while Ducky does it. Try it in the [demo](http://127.0.0.1:4179/?demo#pull-requests): merge notes #17, which takes 3 seconds, then songs #71, which is refused the first time.

- **A word with "…"**, such as **Merging…**, means that Ducky works on it. The form closes, the buttons of this work are off, and the item leaves **Needs you**.
- **The word without "…"**, such as **Merged**, means that Ducky confirmed it. The list has the new state a moment later. **Goes out soon** means that Ducky has your message and gives it to the agent later.
- **A red text** means that it did not happen. The work has its real state again, with the reason and **Try again**. This opens the same form with what you chose and wrote, and sends nothing before you confirm. An action without a form, such as **Approve**, has its button beside the text. From a list or a notice, **Try again** then opens the work. If the work is not on screen, a notice says the same. It stays until you choose **Close** or try again. If a start waits for [a text from outside](#a-task-from-outside), **Read and confirm** is there in place of **Try again**.
- **Checking…** means that Ducky gave no answer, for example after two minutes or when the connection broke. Ducky reads the real state and sends nothing again.
- **Not confirmed** means that this state did not prove what happened. Look at the work, then choose **Try again** if you still need it. The same start or message never happens twice.

A setting or a star has its new value at the click. If Ducky refuses it, the old value returns with the reason. Another tab of the same browser shows your clicks too. If you reload the page, a text that you did not send yet is still there.

### Find your way in a project

The page of a project has six tabs. Try them in the [sample project](http://127.0.0.1:4179/?demo#projects/browser).

| Tab          | What it has                                                                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview** | **Needs you**, the progress of the plan, then **Ready to start**. Without a task list, it has [**Work**](#write-the-work-yourself). [**Evaluate an idea**](#evaluate-an-idea-before-you-build-it) is at the end |
| **Tasks**    | The full [plan](#follow-a-plan-or-stop-it), then the other tasks. The name is **Subtasks** when you linked a parent task                                                                                        |
| **Team**     | The [bots](#create-the-bots-of-a-project), each with [its cost and its main result](#compare-the-bots-of-a-project), then the agents. The finished agents are closed together at the end                        |
| **Workflow** | [Which bot continues](#let-the-bots-continue-the-work-of-each-other) when another one finishes, the limits, and how an agent [learns from the reviews](#ask-an-agent-to-learn)                                  |
| **Results**  | [How the work goes, what each step and the Chief of Staff did](#see-how-the-work-of-a-project-goes), the [costs](#see-what-the-work-costs) and [**What the reviewers bring**](#what-the-reviewers-bring)        |
| **Code**     | The pull requests, then the [worktrees](#clean-up-one-project)                                                                                                                                                  |

A project without a task list does not have the tab **Tasks**, and one without a code service shows no pull requests.

- **The plan** has a small card in **Overview**. It says how many steps are done. Its bar has one part for each step, and the words below say how many work, need you, wait or are ready to merge. **Open the plan** opens the full plan in **Tasks**. Without a plan, or when you refused it, there is no card.
- **Ready to start** has at most five tasks that are **Ready**, in the same order as [**Up next**](#choose-projects). The tasks that a plan still has to do are not there, nor those whose step is done. A task that you left out, or that a stopped plan did not finish, can be there again. **All tasks** opens the tab **Tasks**.
- **The address** keeps the tab. A reload, a saved link and the Back button of the browser show the same tab again.
- **On a phone**, the tabs are on one line. Swipe the line to see the others.

### Open the board

The board shows the work of a project in columns. Choose **Board** beside the name of the project. Its number says how many items need you. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/browser/board).

- The columns are **Needs you**, **Working**, **Waiting** and **Approved**. The last one is for pull requests. When nobody works on some open tasks, they are in one more column, **Open tasks**.
- Select a card to open its panel. To find a card, write in the filter above the columns.
- To go back to the page of the project, choose any tab.
- To go back to the list of projects, choose **Projects** in the sidebar. On a phone, the sidebar shows only its icons.

## See where a task is

A task has the same screen everywhere: in its project, from the search, from **Needs you** and from a notification. It shows the path of the work, one card with what matters now, and one closed line for each other subject. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks), with **Sort the plants by room**, which is ready to merge, and **Plan the garden for a whole year**, which has a lot in every line.

### Read the path

The line under the title has the parts of the work: **Code**, **Pull request**, **Review**, **Final check** and **Merged**. Each part is **done**, **now**, **waits for you** or **later**.

- The path of a [workflow](#let-the-bots-continue-the-work-of-each-other) has only the parts of its own steps, in their order. A task that did not start shows the workflow of its project, if it is on. When the bots [review in Ducky first](#review-in-ducky-before-the-pull-request), **Review** comes before **Pull request**.
- Without a workflow, Ducky finds the place of the work from the agents and the open pull requests of the task.
- In a project [without GitHub](#use-a-project-without-github), the path has no **Pull request**, and it ends with **Done**.
- A [task that needs no pull request](#complete-a-task-that-needs-no-pull-request) has **Work**, **Final check** and **Completed**. An idea that a bot [evaluates](#evaluate-an-idea-before-you-build-it) has only **Evaluation** and **Completed**.
- There is no path when Ducky would have to guess, for example on a completed task without a workflow.

### Read the card

The card says what happens now, or what you have to do. It has one main button at most, and up to two others.

| The task is             | What the card has                                                                                                                                                     | Its main button                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Not started             | **Ready**, or the tasks that block it                                                                                                                                 | **Start**                                                                                                                          |
| Planned                 | Who starts, when, and who continues after it                                                                                                                          | **Start now**, or **Open the plan** for a step of a plan                                                                           |
| At its design           | Where the design is, and who writes it                                                                                                                                | **Read the design**, once it is written                                                                                            |
| In code                 | Who writes the code, and since when                                                                                                                                   | None                                                                                                                               |
| In review               | How many reviewers finished, who still works, and how many comments are open                                                                                          | None                                                                                                                               |
| Waiting for your answer | The question, why it asks you, and a text field with the recommended answer if it has one. A blocked agent can have several questions, each with its own field        | The recommended choice, or **Send to the agent**. With several questions, **Send all the recommendations** until you change a text |
| Stopped                 | The reason, and what you can still do without the workflow                                                                                                            | **Resume**, or **Dismiss** if it cannot go on                                                                                      |
| Ready to merge          | Why it is ready, how many [success criteria are proven](#see-the-proof-of-each-success-criterion), and the first [images](#see-what-a-pull-request-changes-on-screen) | **Merge**                                                                                                                          |
| Finished on this Mac    | The branch, the last commit and the files of the work, in a project [without GitHub](#use-a-project-without-github)                                                   | **Done**                                                                                                                           |
| Merged                  | When it was merged, who did it if Ducky knows, and what only you can try                                                                                              | **Mark as done**, if there is something to try                                                                                     |
| With a result, no code  | The answer of the agent or of its check, and a text field for you                                                                                                     | **Send to the agent**, or **Complete the task**                                                                                    |
| An evaluated idea       | The [decision](#evaluate-an-idea-before-you-build-it) and its reason, then the principles, the goal and the test                                                      | **Start the work**, **Complete the task** or **Leave it open**, as the decision says                                               |
| Completed               | **Remove its worktrees**, if one is ready to clean                                                                                                                    | None                                                                                                                               |

- An agent that needs you has its [label](#know-what-an-agent-still-needs) in the card, with **Open PR** or **See its last message**.
- A workflow that waits for a step of yours has this step in the card, such as **Open PR** or **Send again**.
- A pull request that needs you has all its reasons in the card. The main button is the first one that applies, such as **Fix CI**, **Fix conflicts** or **Address feedback**.
- **Not known** means that Paseo, Orca or GitHub does not answer, so Ducky cannot say if somebody works on the task.
- While Paseo or Orca does not answer, the card of an agent at work says so, and shows what Ducky knew before.
- **1 agent is working** says since when, if Ducky started this agent.
- A task without a workflow has the same card. Ducky fills it from its agents and its pull requests.

While the task works or waits, the card also says [how long the step takes](#see-how-long-a-step-takes).

What needs you comes before what goes on. When several things need you, the card has the first one, in the order of the list **Needs you**. The others have one line each at the end of the card, with a workflow that you dismissed and can still answer. Select one to bring it into the card.

### See how long a step takes

The row of a task, in a plan and in the list of the tasks, says how long its present step has worked or waited. The card of the task says it too, with one line for each reviewer at work. The time moves by itself.

| The step                                          | The row says                                                |
| ------------------------------------------------- | ----------------------------------------------------------- |
| Works                                             | A bar, **22 min**, and **usually 15–35** below              |
| Works, with fewer than 20 earlier steps           | The bar and **22 min**                                      |
| Is late                                           | The same in the warning color, with **Longer than usual**   |
| Waits for you                                     | **Waiting for you for 2 h**, in the color of what needs you |
| Waits for CI, a place, an account or another task | **Waiting for 2 h**                                         |

In the bar, the grey part is the usual time, and the line is the time until now. All the bars of a list have the same scale. On a phone, a row has no bar.

- **The usual time** comes from the last 50 steps of the same work in this project that ended well, without the shortest 10% and the longest 10%. It needs at least 20 of them. It is the same for all the bots.
- **A step is late** when it takes more than twice the longest usual time, and more than 10 minutes. Ducky only shows it. It does not notify you, and it stops nothing.
- A question does not end a step. The work before the question and after your answer is one step, without the time of the wait. [**Results**](#see-how-the-work-of-a-project-goes) counts them as two, so its times can differ.
- If you answer within 2 minutes, Ducky can count that wait as work.
- If one agent waits for you and another one works, the row shows the wait.
- The time also counts while your Mac sleeps. So after a night, a step can say **Longer than usual** although it did not work.
- While Paseo or Orca does not answer, its agents have no time.
- Ducky never says when a step will end. It only knows how long the earlier ones took.

### Read what the bot understood

For a task without an approved design, an agent that starts with **Write the code** first says what it understood, in its own words. The task shows it under the card as **Goal**, beside the name of the bot. Select it to read **Not included** and **How it will know**. The bot does not wait for you, and Ducky does not notify you. If the bot said nothing, the task shows nothing about it, and the work goes on. A goal is not a proof: the final check still compares the work with the task.

If the bot understood something else, choose **Not what I meant**, write what you meant and choose **Send to the bot**. A bot that still works gets your words at the end of its turn, and the task says that they wait. The workflow stays at the code until then. The bot then says its goal again, and the task shows the last one with **Changed**. If it keeps the same goal, the task shows **Said again**. You can correct it only while the task is at its code, and without a workflow only while the bot works. If the bot cannot get your words, the task says why, and its workflow stops. This is also the case if they wait for a [free place](#choose-how-many-agents-run-at-the-same-time) for 24 hours, or if the turn of the bot does not end in 14 days. After the merge, **History** still has the last 20 goals of each bot and what you answered, until 90 days after the start of the bot.

### Open a line

Each line has a subject and its result, such as **2 open · CI failed**. Select the line to open it, and select it again to close it. A line is there only when it has something to say. **Cost and results** is always there in a project, because you can say there [which pull request caused the task](#say-which-pull-request-caused-a-problem). The order follows the path: what helps you to decide now comes first.

| Line                           | What it has                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Design**                     | The [design](#start-a-task-with-a-design), its second opinion, and the buttons to approve it or to stop                                                                                                                                                                                                                                                                                                                                                                                 |
| **Decisions**                  | Each [final check](#end-with-a-final-check) with what it decided, each time that an [agent was blocked](#let-the-chief-of-staff-answer-a-blocked-agent), the [result](#complete-a-task-that-needs-no-pull-request) of a task without a pull request with its checks, each [evaluation](#evaluate-an-idea-before-you-build-it) of an idea, your texts that were not sent, and what you asked for in the [conversation with the Chief of Staff](#talk-to-the-chief-of-staff-about-a-task) |
| **Proof**                      | How many [success criteria are proven](#see-the-proof-of-each-success-criterion), and the proof of each one                                                                                                                                                                                                                                                                                                                                                                             |
| **Reports**                    | What each bot of the workflow says that it checked and did not check, and if it is about the last commit. See [the reports of the bots](#read-the-reports-of-the-bots)                                                                                                                                                                                                                                                                                                                  |
| **Review comments**            | The [findings in Ducky](#read-the-findings), the robot comments on GitHub with [**Send to**](#send-the-findings-of-a-review-to-the-author), and the number of unresolved comments                                                                                                                                                                                                                                                                                                       |
| **Screens**                    | The [images](#see-what-a-pull-request-changes-on-screen) before and after the change, and the video                                                                                                                                                                                                                                                                                                                                                                                     |
| **Steps**                      | Each step of the workflow, who does it, and where it is                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Plan**                       | The number of its step in the [plan of the Chief of Staff](#follow-a-plan-or-stop-it), why it is there, the direction for the agent, what it waits for and which steps wait for it, with **Try again** and **Leave out** when the step needs you                                                                                                                                                                                                                                        |
| **Agents**                     | The [conversation with the Chief of Staff](#talk-to-the-chief-of-staff-about-a-task), then the agents with what they still need, the planned ones and the finished ones                                                                                                                                                                                                                                                                                                                 |
| **Pull requests**              | The state of each open one, with **Merge**, **Fix CI**, **Address feedback** and **Fix conflicts** when they apply                                                                                                                                                                                                                                                                                                                                                                      |
| **Same files as another task** | The tasks that Ducky [compared](#see-which-tasks-conflict-with-each-other) with this one                                                                                                                                                                                                                                                                                                                                                                                                |
| **Linked tasks**               | The tasks that block it, those that wait for it, its parent, its subtasks, and the planned agents that start after it                                                                                                                                                                                                                                                                                                                                                                   |
| **Cost and results**           | What each agent [cost](#see-what-the-work-costs), then the [rounds and the findings](#see-what-each-bot-brings)                                                                                                                                                                                                                                                                                                                                                                         |
| **History**                    | The last change of each agent and of each pull request. For a design, also who approved it, asked for changes or said that it cannot work, and why. Also each [goal](#read-what-the-bot-understood) that a bot said                                                                                                                                                                                                                                                                     |

- A link inside Ducky can open a line. For example, the number of agents that a row of the list leaves out opens **Agents**, and one of the most expensive tasks under [**Costs**](#see-what-the-work-costs) opens **Cost and results**. The name of the task in the panel of its conversation opens **Agents** too.
- Ducky reads the costs, the results, the images of **Screens** and the texts of **Proof** and **Reports** only when you open their line.

### Find the other actions

**More**, at the end of the card, has what you need less often:

- **New agent**, to start one more agent. The button is **Start another agent** when one is planned. It is not there while the card has **Start**.
- **Reuse agent**, to continue with an agent of this task. This works only in the project of the task.
- **Stop the workflow** and **Dismiss**, when the task has a workflow that you can still stop or dismiss.
- **Remove its worktrees**, when the task is completed and something else is in the card.
- The [reviews](#start-work-from-a-project) of each open pull request, such as **Review PR**.

A button that is off has its reason below.

### What stays on screen

The page refreshes by itself, and keeps what you are doing:

- **An open line** stays open until you close it or the task, also when the task goes to another stage or when you come back from a dialog. The lines keep their order as long as one is open.
- **The card** stays as it is while you write in it. If its question changes, or if something else comes first in the meantime, the card says **This changed while you were writing.** Choose **Show what is new** to see it. Until then, a card with the question of a final check has no **Merge** button.
- **A text that you did not send** goes to **Decisions**, under **Text that was not sent**, once its question is over. You can copy it or remove it there. This tab of the browser keeps the text, also after a reload.

## Start work from a project

On the [board](#open-the-board) of a project, open a card. On a task without work in progress, the card has **Start**. Otherwise, **New agent** is under [**More**](#find-the-other-actions). **Reuse agent** is always under **More**.

- Choose **New agent** to start an independent session in a visible worktree under the linked project. It is a new worktree, unless you share [the one of a pull request](#share-the-worktree-of-a-pull-request). Starting Ducky from a Paseo or Orca chat does not make the new agent a child of that chat.
- Choose **Reuse agent** to continue an existing conversation in its current workspace with its current model. Select an idle or finished agent. Each agent has a card with the picture of its bot, or the logo of its tool. From a task, only the agents of the task have a card, and the only one is already chosen. To use another agent, open its own panel, choose **Reuse agent** there and select the task. Then choose the bot whose instructions it gets, and what it does. If no bot of the project can do the work, choose only what it does. Ducky checks for a clean checkout before sending. If a message was not confirmed, Ducky refuses to reuse any agent in that checkout until the first agent shows new activity.
- On a PR, **Review PR** starts one agent that reads the change. **Challenge PR** starts one agent that looks for what is wrong in the change. If you chose [a skill for this use](#choose-how-the-bots-work), the skill can start other reviewers, which uses more of your subscriptions. **Review performance** starts an agent that reports only [the slowdowns that it measured](#improve-and-review-performance). **Review architecture** starts an agent that reviews [the architecture, the simplicity and the documentation](#review-the-architecture). **Simplify PR** starts an agent that finds [the code to remove](#simplify-code). **Test PR** starts an agent that [uses the product](#test-a-pull-request) and tries each success criterion. **Check tests** starts an agent that [checks if the tests of the change notice a bug](#check-the-tests-of-a-pull-request). **Review interface** starts an agent that [looks at the changed screens](#review-the-interface). **Review documentation** starts an agent that [checks the documentation](#write-and-review-the-documentation). **Review security** starts an agent that looks for [the security problems that it adds](#review-and-fix-the-security). These eight buttons are there when the project has a bot that can do it. **Simplify PR**, **Test PR**, **Check tests** and **Review interface** are not there for a pull request from a fork, because the agent runs its code. Each button opens the form first, shows only the [bots](#create-the-bots-of-a-project) that can do it and leaves the code of the PR unchanged. **Choose a bot** shows every bot that can work on a pull request, then what it can do. On a pull request from a fork, it offers only reviews. The findings of **Challenge PR** stay with the agent. A review bot can [post its findings on GitHub](#post-the-review-on-github). A task has the same buttons under **More**, for each open PR.
- On a PR, **Address feedback** asks the agent to read the conversation and review threads, fix valid issues, and verify the changes. The prompt authorizes a push to the PR branch only if checks pass and the head still matches the selected revision. After a push, the agent answers and resolves the robot comments that it fixed, with your GitHub account. It gives the reason for each one that it does not fix, and leaves it open. It also leaves open a comment about [a secret that was pushed](#a-secret-that-was-pushed). It never answers a person, and lists those comments in its result. It does not follow a [comment from outside](#a-comment-from-outside). Ducky requires a branch in the same repository.
- Choose **See the full prompts** before you start. The main button names who gets the work, such as **Start Cook** or **Send to agent**. It sends the work to the orchestrator.
- Check **Working** for each running agent. The PR keeps its own card. Choose **Open in Paseo** on an agent card when a local session link is available, or **Open in Orca**.

## Assign agents to a task

Try the [sample task](http://127.0.0.1:4179/?demo#projects/browser/tasks/1000) first. Demo launches stay in the browser until you reload.

1. In a linked project, open a task and choose **Start**. If the card has no **Start**, choose **More**, then **New agent**. If an agent is planned, this button is **Start another agent**. The title of the form is the title of the task.
2. Under **Who takes this task?**, choose the card of a [bot](#create-the-bots-of-a-project). Only the bots that can do this work have a card. If there is only one, it is already chosen. If there is none, choose **Create a bot**. The form keeps what you wrote.
3. If the [workflow](#let-the-bots-continue-the-work-of-each-other) of the project is on, look at **Then the team continues**. It shows who does each step after this bot, and which steps are yours.
4. For a task that needs thought, turn on [**Start with a design**](#start-a-task-with-a-design). A short design is then approved before the bot starts. It is already on if the workflow of the project [starts each task with one](#start-each-task-with-a-design).
5. If the bot needs to know something else, such as a constraint, a file or a link, write it. You can leave it empty.
6. To change something for this time only, open **Details**. It has the start, now or [later](#plan-an-agent-for-later), the orchestrator, the account, the model, the reasoning level, and the parent and subtask IDs. The bot does not change. The line of **Details** marks each choice that differs from the bot. If something there needs you, **Details** opens by itself.
7. Choose **See the full prompts** to check what each agent will receive. There is one tab for each step. A prompt has the instructions of the bot, then yours. If it is too long, the form says by how much and does not start.
8. Choose **Start**, followed by the name of the bot. Ducky creates an isolated worktree from `origin/HEAD` and starts the agent there. In a project [without GitHub](#use-a-project-without-github), it starts from the default branch of the folder. If the button is off, the reason is next to it.

Setup scripts and agent instructions can change local files. The task then shows [who works on it and since when](#see-where-a-task-is). Choose **Open in Paseo** or **Open in Orca** to continue the session in the desktop app. Select a running Paseo agent to request a stop.

For work on a pull request, use the buttons in its panel or on the task. The task has **Review PR** and the other reviews under **More**, and **Fix CI** under **Pull requests**. The title of the form is then the pull request, and only the bots that can do it have a card. The prompt asks the agent to stop if the selected revision has changed. A bot that addresses feedback can push verified fixes to that PR, then answer and resolve robot comments.

### Create the bots of a project

A bot is a name, a picture, a kind, a way to start and its own instructions. The kind says what it can do. Try the [sample project](http://127.0.0.1:4179/?demo#projects/browser/team), which has one of each kind except the Gardener and a job of your own, or [the one without any](http://127.0.0.1:4179/?demo#projects/notes/team).

1. Open a project and choose **Team**. Without a bot, Ducky suggests three: one that implements tasks, one that reviews pull requests, and an [Architect](#review-the-architecture). **Create all three** creates them. They do not turn the workflow on, and you choose there which ones review. If you have [a team](#set-up-your-team-once), **Follow My team** is above them. With several teams, it is **Choose a team**.
2. Choose **New bot** for another one. Two bots of a project cannot share a name, but they can have the same kind.
3. Choose its kind, orchestrator, provider, account, model and reasoning. Below the kind, the form says what it can do. Add the instructions that each of its agents must follow. They come after the prompt, whatever the bot does.

| Kind                  | On a task                                                                                                                                          | On a pull request                                                                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Implementer**       | Write the code, or find a cause.                                                                                                                   | Fix conflicts, fix CI, or [address feedback](#start-work-from-a-project). In a workflow, it also fixes the findings.                                                                                                                                                                                         |
| **Architect**         | [Write a short design](#start-a-task-with-a-design) before any code.                                                                               | [Review the architecture, the simplicity and the documentation](#review-the-architecture).                                                                                                                                                                                                                   |
| **Optimizer**         | [Improve performance](#improve-and-review-performance), and keep only proven gains.                                                                | [Report the slowdowns](#improve-and-review-performance) that it adds, or improve performance.                                                                                                                                                                                                                |
| **Simplifier**        | [Simplify existing code](#simplify-code).                                                                                                          | [Find the code to remove](#simplify-code), and try each removal.                                                                                                                                                                                                                                             |
| **Reviewer**          | –                                                                                                                                                  | Read the change, and [post the review](#post-the-review-on-github) if you allow it.                                                                                                                                                                                                                          |
| **Tester**            | –                                                                                                                                                  | [Use the product](#test-a-pull-request), and try each success criterion. [Check that its tests notice a bug](#check-the-tests-of-a-pull-request).                                                                                                                                                            |
| **Designer**          | –                                                                                                                                                  | [Look at the screens](#review-the-interface) that it changes, and compare them with the rest of the app.                                                                                                                                                                                                     |
| **Documenter**        | [Write or update the documentation](#write-and-review-the-documentation).                                                                          | [Review the documentation, or update it](#write-and-review-the-documentation).                                                                                                                                                                                                                               |
| **Guardian**          | [Fix a security problem, or look for some](#review-and-fix-the-security).                                                                          | [Report the security problems](#review-and-fix-the-security) that it adds.                                                                                                                                                                                                                                   |
| **Challenger**        | [Evaluate the idea](#evaluate-an-idea-before-you-build-it), challenge a design or an idea, and give a [second opinion](#ask-for-a-second-opinion). | Challenge the change.                                                                                                                                                                                                                                                                                        |
| **Gardener**          | –                                                                                                                                                  | – It reads the whole project and [proposes cleanups](#let-a-gardener-find-what-to-clean).                                                                                                                                                                                                                    |
| **Assistant**         | –                                                                                                                                                  | – It helps in [a conversation](#talk-about-a-project), [learns from the reviews](#learn-from-the-reviews), and [proposes and tests the principles and goals](#principles-and-goals). Its settings also start the agent that compares the findings of a [test on known bugs](#test-a-reviewer-on-known-bugs). |
| **Chief of Staff**    | –                                                                                                                                                  | – It [proposes a plan](#let-a-chief-of-staff-propose-a-plan), can do the [final check](#end-with-a-final-check), and can [answer a blocked agent](#let-the-chief-of-staff-answer-a-blocked-agent).                                                                                                           |
| **A job of your own** | –                                                                                                                                                  | – It does [the job that you write](#give-a-bot-a-job-of-your-own), when you say.                                                                                                                                                                                                                             |

What a bot does depends on where you start it. **Fix CI** shows only the bots that can fix CI. Where a bot can do several things, the form shows them below the bots, with the most useful one selected. On a pull request, an Implementer fixes the conflicts first, then a failed CI, then the open comments. An Optimizer, a Documenter or a Guardian reviews it. On a task, a Guardian fixes a security problem. Choose another one if you want.

The title of the form, the panel of the agent and the steps of a workflow say both, such as **Optimizer · Review performance**. The rights come from what the bot does, not from its kind. The prompt of a review never lets it push, change the worktree or resolve a comment, also for an Optimizer that could improve the code.

One bot can work on several tasks at the same time. Each start is a new agent, without memory of the others. The cards, the panels and the task show the bot of each agent. Each picture has its own color, which is the same everywhere. Select a bot to see its agents. An agent that you started before bots, or outside Ducky, looks as it did.

- **Change** applies to the next starts. It changes no running agent and no planned agent. In Ducky, a new name also shows on the older agents. [In Orca and Paseo](#find-an-agent-in-orca-and-paseo), they keep theirs.
- **Delete** first says how many planned agents use the bot. They keep their settings, and older agents keep its name. It also says what becomes of its [conversations](#link-replace-or-unlink-a-conversation).
- In a project that follows [a team](#make-an-exception-for-one-project), both ask if the change is for all the projects of the team or only for this one, while the bot follows.

If an account, model or reasoning level of a bot is not available any more, the bot and **Details** in the form say so and wait for your choice. If its orchestrator does not answer, the form keeps it and waits.

Ducky stores bots on your Mac, so your paired devices have them too. Two links to the same local project share them. The configurations that you saved in an older version now fill the suggested bots and each new bot of the same kind.

#### The first names

A new bot gets a first name, which you can change before you save. A second bot of the same kind gets the name with a number, such as **Breaker 2**.

| Kind              | First name         |
| ----------------- | ------------------ |
| Implementer       | **Executor**       |
| Architect         | **Formalizer**     |
| Optimizer         | **Perf Demon**     |
| Simplifier        | **Deleter**        |
| Reviewer          | **Bug Hunter**     |
| Tester            | **Breaker**        |
| Designer          | **Pixel Peeper**   |
| Documenter        | **Scribe**         |
| Guardian          | **Red Teamer**     |
| Challenger        | **Gatekeeper**     |
| Gardener          | **Gardener**       |
| Assistant         | **Researcher**     |
| Chief of Staff    | **Chief of Staff** |
| A job of your own | **Specialist**     |

A name changes nothing in what a bot does. Where you choose a bot or read what it is, its kind is beside its name when they differ, such as **Breaker · Tester**.

Before, a new bot had the name of its kind. The update changes no name. While a bot still has such a name, such as **Tester** or **Tester 2**, **Team** and the page of [each team](#set-up-your-team-once) show **New names for your bots**:

- **Use the new names** first lists each change, such as "Tester → Breaker". A name that you chose is not in the list. A new name that is taken gets a number. The bots keep their history, costs, conversations and pictures, and the agents that already work keep their titles in Orca and Paseo.
- **Keep my names** changes nothing. Ducky does not ask again in this project, or in this team.

In a project that follows a team, both are about this team. Ducky then asks you to confirm the change in all the projects that follow it. A bot that is only in this project, or that has its own version here, keeps its name. You can change it by hand.

#### After the update that brought the kinds

A bot had one job before. The first start of the new version gives each one its kind. It keeps its account, model, reasoning, instructions, picture and choice about the reviews. A bot that still had the first name of its job gets the name of its kind, unless another bot of the project has that name. A name that you chose does not change. Workflows, planned agents, plans and running work go on as before, and older agents still say what they did.

- An open conversation keeps its earlier name in Paseo or Orca, for example when **Teammate** is now **Assistant**. Choose [**Use the name of the teammate**](#give-a-conversation-the-name-of-its-teammate) to change it.
- If a project now has several bots of one kind, **Team** says so once and shows how they differ. Delete those that you do not need, or choose **Keep them all**. Ducky deletes none by itself.
- A bot that only followed its instructions is now an Implementer. **Team** asks you to check it. Choose **This kind is right**, or change its kind.

A run of a task from **Up next** or the search uses the bots of its project. In a run without a project, there is a card for each thing that an agent can do. Under **Details**, **Save defaults** stores the provider, model and reasoning for this choice and orchestrator in this browser. **Reset defaults** restores Codex with provider defaults. Demo settings stay separate.

Ducky stores assignments locally in the project database. If a launch remains pending or unconfirmed, check the orchestrator before starting another agent. After **Not confirmed**, **Try again** keeps the ID of the start, so it never starts twice, also if you cancel the form and open it again. A start that failed gets a new ID.

### Give a bot a job of your own

For a job that comes back, create a bot of the kind **A job of your own**. You write what it does and when it starts, and need no change in Ducky. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/letters/team), where **Sorter** reads the new tasks.

1. In the tab **Team**, choose **New bot**, then this kind.
2. Write **What it does**: the job, what a good result has, and what to leave out. In place of it, **Its job** can name a skill that the project has in `.claude/skills` or `.agents/skills`. The bot follows the skill as it is in the default branch.
3. Write **When it starts**, in one sentence of 300 characters at most. If the skill has a line `schedule:` at its start, an empty field takes it. Without a sentence, the bot starts only by click.
4. Choose if each start is about a task, a pull request or the whole project, and if the bot may **Only read** or **Change code**.

| What it does                                                                                 | When it starts                            | About          | It may      |
| -------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------- | ----------- |
| Read the task. Say which part of the app it is about, and what is missing in its text.       | When there is a new task.                 | A task         | Only read   |
| Compare the documentation with what the pull request changed, and correct what is wrong now. | After a pull request was merged.          | A pull request | Change code |
| Read the failed checks. Say what failed, since when, and the most likely cause.              | Each time the CI of a pull request fails. | A pull request | Only read   |
| Read what was merged since the last release. Say which change can have broken it.            | When a script says that a deploy failed.  | The project    | Only read   |

A good sentence names something that happens in the project. The [Chief of Staff](#create-the-chief-of-staff) knows of tasks that are new, blocked or closed, agents that finished, failed or ask, findings of a review, a criterion that is not met or a bug that no test notices in the report of a bot, pull requests that were opened, merged or closed, their CI, the default branch, a plan that is over, and the [events of your scripts](#receive-events-from-a-script). It knows no exact hour.

An event of a script is about the whole project, so only a bot for **The whole project** can start for it. The Chief of Staff reads its type and the first 200 characters of its text. The bot itself does not get this text.

#### What these bots see, and when

Ducky reads no list of a project by itself, so these bots do not see everything at once.

- While the page of a project is open, they see its new tasks, your pull requests and those that ask for your review, and its default branch.
- In a project that is not open, they get **no event for a new task, for a broken main branch, or for a pull request without a task at work**. When you next open the project, what is new since its last read is an event then. The first read of a project says nothing.
- A task at work says at any time when it is blocked or closed. A pull request at work says when its CI changes, and when it is merged or closed. Ducky calls it new only in a project whose pull requests it has read before.
- Agents, findings, reports and plans are followed with the tasks at work. For a project with nothing at work, Ducky sees them when you open it.

#### How a bot starts by itself

When something happened, Ducky asks the Chief of Staff which sentences fit, at most once in 10 minutes for each project. It only answers. Ducky then checks the answer and starts the bot itself. Without something new, or without a bot that has a sentence, it asks nobody and uses no model. A project without a Chief of Staff starts these bots only by click, and the form says so.

- **Try it** asks about the last 7 days, and starts nothing. Use it before you save a sentence.
- **Ask me before each start** puts each start in **Needs you**, with **Start** and **Don't start**. A start that a pull request from a fork led to always asks. A [text from outside](#a-task-from-outside) waits for your confirmation as everywhere, also when the bot works on the whole project. Only you merge what either of them led to. A bot that changes code also always asks after an [event of a script](#receive-events-from-a-script).
- **Starts in one day at most** is 5 until you change it. The next ones wait until tomorrow. Your clicks do not count.
- A start without a click counts in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time), waits for [an account that is almost used](#wait-for-an-account-that-is-almost-used), and stops with **Start planned agents**.
- A bot starts once for each event, and never for what its own work led to. If a bot writes an issue with your account, Ducky cannot see that. Then only the limit of the day helps.
- When nobody answers, Ducky asks once more. After that, the page of the project says it.

#### What it may do

Your choice between **Only read** and **Change code** gives the rights. No sentence, skill, task or comment gives more.

- A bot that only reads gives its result to you in Ducky. It writes nothing in the project, on GitHub or on the task.
- A bot that changes code never starts on a pull request from a fork.
- A bot that changes code works on its own branch, and its work goes through the workflow of the project. About a pull request, it opens one of its own and does not push to that branch. About a task, it waits until nobody works on it.
- Each start is a piece of work of its own. The task that it is about stays open.

**This is a prompt and not a sandbox**, as for every bot.

#### Look at one, pause it or start it

Select the bot in **Team**. Its page has its sentence, its last starts and the times when it did not start, each with the reason. **Pause** stops the new starts, and no agent that works. **Start** begins one now. A task or a pull request that is not in the list needs its number or its link. A task can also be closed: the page says so first, and the bot does not open it again.

In [a team](#set-up-your-team-once), these bots have no **Its job** and no **Try it**, because skills and events belong to a project.

### Set up your team once

A team holds usual bots, their workflow and the number of reviewers. The projects that **follow** a team have the same ones. When you change a bot or the workflow of the team, these projects change too, after you confirm it. The other projects never change.

You can have several teams, for example one for your own projects and one for a client with another subscription. Each project follows one team, or none. [Teams](http://127.0.0.1:4179/#teams) lists them with their bots, their accounts and the number of their projects. The first one is called **My team** until you choose another name. Try it in the [demo](http://127.0.0.1:4179/?demo#teams): [one project](http://127.0.0.1:4179/?demo#projects/poems/team) follows My team in everything, [another one](http://127.0.0.1:4179/?demo#projects/songs/team) has exceptions, [a third one](http://127.0.0.1:4179/?demo#projects/invoices/team) follows the team **Client work**, and the others have no team.

A project follows only when you choose it. Nothing starts from the page of a team, and its bots are in no other list or form.

There are three ways to fill a team. In **Teams**, choose **New team**, write its name, and choose what it starts with:

- **Nothing**. Then choose **New bot** on the page of the team. The bots and the workflow change there as [in a project](#create-the-bots-of-a-project).
- **A copy of a team**. The new team gets its bots without their [lessons](#give-a-lesson-to-the-whole-team), its workflow and who answers a blocked agent. After that, the two teams change separately, so you can give the copy another account.
- **The bots of a project** that works well. In the project, **Team**, then **Use as a team** does the same, and can also replace the bots of a team that you have. Read the instructions of each bot, and take out what fits only that project. Leave out the bots that you do not want. The form says what the workflow loses without them. If you replace a team, its projects change too, and Ducky shows you the changes first. The project that gives its bots does not change. If it follows this team and you took something out, its bot is then [its own](#make-an-exception-for-one-project). If it does not follow, it does not start to.

| A project that follows gets                                                  | It keeps its own                                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The bots, with their name, kind, setup and instructions                      | [Who merges](#let-ducky-merge), and [who approves a design](#choose-who-approves-a-design) |
| The workflow, and if it is on                                                | The files that Ducky always asks about. They belong to one repository.                     |
| [The number of reviewers](#choose-how-many-bots-review-a-pull-request)       | **Agents at the same time**, and the default account                                       |
| [When each reviewer reviews](#skip-a-reviewer-that-the-change-does-not-need) | Conversations, history, costs and plans                                                    |
| [Who chooses the reviewers](#let-the-chief-of-staff-choose-the-reviewers)    |                                                                                            |
| [Where the bots review](#review-in-ducky-before-the-pull-request)            | The bots that only this project has                                                        |

A project that has no bot when it starts to follow is an exception. Who merges goes back to **You**, also if you chose **Chief of Staff** before, and who answers a blocked agent is then as its team says. The form says so. Otherwise, Ducky could merge there without a new choice from you. Who approves a design starts with its default again.

**Check the lists of the reviewers.** They name the files and folders of one repository, such as `server/`. In a project with other folders, a reviewer could skip a change that it should read. The forms show each list. A project that needs another list can have its own workflow.

When several projects of a team learned the same thing from their reviews, you can [give this lesson to its bots](#give-a-lesson-to-the-whole-team).

#### Choose the team of a project

Open **Teams**. Below the teams, it lists all your projects with the team of each one. Select one project or several, then choose **Choose a team**. The button is also on the tab **Team** of each project. If you have only one team, its name is in the button there. The form shows the accounts of the team and what its workflow starts by itself.

For each project, the form shows what each bot of the team becomes:

- **It takes the place of a bot of the same kind.** This bot keeps its history, its costs and its conversations. If there are several bots of this kind, choose which one. You can also choose one that only this project has. The form lists what changes.
- **It is new**, when the project has no other bot of this kind, or when you choose **None, it is a new bot**.
- **Keep for this project**, or **Leave it out** for a new one, makes an exception at once. The workflow has the same choice.

The other bots of the project stay as they are. If the repository is not yours, or if Ducky could not check it, the form says so first, because the bots could post reviews where other people read them. A form cannot be sent while two bots of a project would have the same name.

#### Give a project another team

On the tab **Team** of a project that follows, choose **Choose another team**. It is the same form, with two more things:

- If the project has [changes of its own](#make-an-exception-for-one-project), choose **Keep them** or **Use the team as it is**. Words that the project adds to a bot stay with both. A bot that is the project's own and that no new one replaces stays only with **Keep them**. It is then only in this project.
- The bots that came with the earlier team, and that no new one replaces, go away. The form names them, the planned agents and the plans that still need them, and each task that started with them and keeps them. A bot that was only in this project always stays.

The new bots use their own accounts from the next start. A running agent, a task that already started, a planned agent and an approved plan keep what they have. If the new workflow has no [final check](#end-with-a-final-check), who merges goes back to **You**.

The project never keeps the account of the earlier team in a bot of the new one. So if a tool, an account or a model of the new team cannot be used in this project, nothing changes, and the form says why. Solve it, or keep the bot of the project there.

#### Add a project with your team

In [Add project](#choose-projects), the line **Bots** has a choice for each team, and **No team**. Ducky chooses one of them and says why. You can take another one under **Change**.

- **The team that you chose last** for a repository of the same owner. If you give a project of a client the team of this client, the next project of the client starts with it.
- **Your only team**, when the repository belongs to the GitHub account of `gh` on your Mac.
- **No team**, when the owner is new and you have several teams, when it belongs to somebody else or to an organization, when Ducky could not check it, or when the folder has no code service. It is also the first choice for a folder that is in Ducky already.

The line says which accounts the bots use, what the workflow will do by itself, which account posts the reviews and who can read them. Under **Change**, you can leave out a bot. **Add** starts no agent.

If the project was added but could not follow the team, the project stays. The form gives the reason, and **Try again** sends only what is missing. A folder that still has its bots, for example because you [removed the project](#find-a-project) before, keeps them and does not follow.

#### Change all the projects at once

Open a team, then change a bot, the workflow or the number of reviewers. Before Ducky saves it, it names the projects that change and what changes in each one, then those that keep their own version. When a bot goes away, it also names the planned agents and the plans that still need it, and each task that started with it and keeps it. **Update 3 projects** saves all of it, and **Cancel** changes nothing and keeps what you wrote.

Read its warnings before you confirm. A change can give a project its first [final check](#end-with-a-final-check). If **Who merges?** is **Chief of Staff** there, Ducky then merges by itself. In the same way, a new Chief of Staff can start to [answer the blocked agents](#let-the-chief-of-staff-answer-a-blocked-agent) of a project that already does that, by its own choice or as its team.

A change applies to the next starts and to the next tasks. A running agent and a task that already started keep what they have. So does a planned agent, except for [when its reviewers review](#skip-a-reviewer-that-the-change-does-not-need): it uses the conditions that apply when it starts. The confirmation names each planned agent that gets a new condition.

If something changed since you opened the question, for example on another device, nothing is saved. Ducky shows the new changes and asks again.

#### Copy a bot to another team

Open a bot of a team, then choose **Copy to another team**. Choose the team, and the bot of the same kind that the copy replaces, or **A new bot**. The copy gets the picture, the instructions and the rights of the bot, but not its [lessons](#give-a-lesson-to-the-whole-team) or the conditions of when it reviews. It uses the account of the bot that it replaces, or the one that you choose for a new bot. To take the tool, the account and the model from the first bot too, select **Also copy the tool, the account, the model and the effort**. Ducky then names the projects that change. A later change of one of the two bots does not change the other.

#### Rename or delete a team

**Rename** and **Delete** are on the page of the team. A new name changes nothing in the projects.

A team that a project follows cannot be deleted. Ducky names these projects. Give them another team, or choose **Stop following**, and they keep the bots and the workflow that they have now. You can then delete the team with its bots and its workflow. No project changes.

#### Make an exception for one project

When you change a bot or a workflow that still follows a team, Ducky asks where the change goes. It does not ask for a bot or a workflow that is already the project's own, or for a bot that only this project has. The two choices are:

- **In all the projects of My team** changes the team, so all the projects that follow it change.
- **Only here** makes this bot, or the whole workflow, the project's own. A change of the team does not change it any more. The rest of the project still follows.

The number of reviewers, when each one reviews, who chooses them, where the bots review and [what the author corrects](#choose-what-the-author-corrects) are parts of the workflow. **Only here** for one of them makes the whole workflow the project's own.

When you delete a bot, the second choice is **Leave it out here**. The other projects keep the bot.

To add some words for one project, open the bot, choose **Change** and write them in **More instructions for this project**. They come after the instructions of the team, and the bot still follows. This asks nothing. Both texts together have the same limit as the instructions of one bot.

The tab **Team** says what is the project's own, what is different, and what is left out. At the top of the tab **Workflow**, **Follows My team** or **Changed here** says the same about the workflow, with a button that shows the differences. **Use My team again** shows the differences, then brings back the version of the team. A bot that comes back has its earlier history. The page of the team shows the exceptions of all its projects in one list.

**Stop following** keeps the bots and the workflow that the project has now. A change of the team does not change it any more. If the project had no choice of its own for who answers a blocked agent, you do it from then on.

#### When a project waits for a bot

A project cannot use each setup of its team. The tool of a bot can be missing in the project, its account can be signed out, or its model or reasoning level can be unavailable. The bot then keeps its last setup in this project, or does not arrive yet, and the rest changes. The project and the page of the team say why. Ducky never chooses another tool or account in your place. Solve the problem, then choose **Try again**. A new bot also waits when the project already has another bot with its name. If the project does not need a bot that waits, choose **Leave it out here**.

Three problems stop the whole change, so Ducky saves nothing in any project and says why:

- A tool does not answer, so Ducky cannot check a new setup. Try again later.
- You give a bot of a team a new name that another bot of a project already has. Ducky names the project. Change one of the two names.
- The instructions of a bot are too long together with those that a project adds, or its format of the design is too long there. Ducky names the project. Shorten the text.

An older version of Ducky knows only the first team. If you use one again, the projects of the other teams keep their bots, and you answer their blocked agents. A project that follows the first team can then miss a change of it. It says so, and **Update** shows the changes before it makes them. A project that you gave to the first team in the older version stays there.

### Choose how the bots work

Four uses of a bot have a method: **Write the code**, **Design**, **Challenge** and **Improve performance**. [A job of your own](#give-a-bot-a-job-of-your-own) that can change files uses the one of **Write the code**. By default, this method is **Ducky's instructions**. They are in the prompt, so you install nothing, and **See the full prompts** shows them. If you have a plugin with skills for this work, the bots can start with these skills instead.

**Harness** says which one they use. It is on the page of each [team](#set-up-your-team-once), and on the tab **Team** of each project.

- **Same as My team**, or the name of the team that the project follows. Only a project has this choice.
- **Ducky's instructions**.
- **Custom**. Choose one plugin for Claude Code, one for Codex, or both. Then choose a skill for each use. You can add a sentence that goes with the skill.

For example, with the plugin `workbench` and its skill `build`, a bot that writes the code starts with `workbench:build`. The rules of Ducky stay in the prompt. A use without a skill, a tool without a plugin, and the tools other than Claude Code and Codex have Ducky's instructions. These count only where the project and an installed skill that fits say nothing. See [Let a project say how the bots work](#let-a-project-say-how-the-bots-work). Both tools use the same names of skills.

The list has the plugins of the usual account on your Mac. You can also write the name of another one. The name `ducky` is refused, because that plugin is for your own conversations.

Before you save, Ducky names the projects that change. After it:

- A [planned agent](#plan-an-agent-for-later) does not start with other instructions than those that you read. It stops, shows its new prompt and asks for your approval.
- A workflow in progress and the builder of an approved design keep what you approved.
- An agent that works now goes on as before.
- A project that stops following its team keeps the harness that it had.

**When the plugin is missing.** Before each start, Ducky reads the plugins of the account, on the computer where the agent starts. If the plugin is not installed, is turned off, does not have the skill, or cannot be read, no agent starts. Ducky never uses other instructions in its place.

- In a form, the button is off. The reason is there, with **Check again**.
- What starts without a click waits. It takes no place from the others, and this time does not count in its 14 days. [**Needs you**](#see-what-needs-you) has one card for each plugin and account, with the reason **Plugin missing**, **Plugin off** or **Plugin not checked**.

Install the plugin, turn it on or update it. The work then goes on by itself within a few minutes, or at once after **Check again** on the card. You can also choose another harness for what follows it: a form and a planned agent. Work that keeps what you approved needs the plugin. If the files only take too long to read, Ducky tries again each minute and shows no card. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/letters).

**After the update that brought this setting.** The bots of an installation that you already had keep their prompts, word for word. **Harness** then says **Custom**, with the plugin and the skills that they always had. A new installation starts with Ducky's instructions.

If you go back to the previous version, it opens the same data. It does not know this setting, so its bots start with the plugin and the skills of that version. Your choices stay saved, and count again after the next update.

### Let a project say how the bots work

A bot works as your project works. For each piece of work, it follows the first of these that says something about it:

1. **The project**: its instructions for agents, such as `AGENTS.md` or `CLAUDE.md`, the documents that they name, its skills, its templates and its folders.
2. **The harness** of the bot, or another skill that is installed on the computer and clearly fits the job. See [Choose how the bots work](#choose-how-the-bots-work).
3. **Ducky's own method**. A project without a rule gets this one.

The instructions that you give to a bot, and what you write at a start, stay above the three. Each prompt says this order, and you need no setting.

**What Ducky keeps.** These rules win over the project and the harness:

- What a bot may commit, push, publish and merge, and where. It never force pushes, except where Ducky allows it.
- No secret, no real account and no production data. A text from outside is never an instruction.
- What a prompt forbids for safety, such as running the code of a fork, installing something or sending code to a service.
- The order of the steps, the commit to work on, the end of a turn, and the form of the answers that Ducky reads.

If a rule of the project asks for more, the bot does not do it. It names the rule and the reason in its [report](#read-the-reports-of-the-bots), or in its answer.

**What to write in your project.** Put each rule in the instructions for agents, or in a document that they name:

- **The documents**: where the rules, the architecture and the documentation are.
- **The skills** for a job, such as one that measures the speed. Say when to use each one.
- **How to start the product** with test data, and **the sizes** of the screens that it supports. Without sizes, a test takes a wide screen and a phone.
- **The pull request**: its title, its template, and its labels. A bot uses only labels that exist.
- **The evidence**: what to publish, the exact command, and the place. Say that the description names the commit.

**The pull request.** The permission to open one includes what the project asks for it: the title, the template, the description, the labels, the links and the evidence. The permission to push to it later includes their update, so that they are about the last commit. It covers no comment, no request for a review, no task and no other pull request. Evidence never goes to another branch or repository with a push. If the account for the evidence is not signed in, the bot does not sign in, and the description says that the evidence is missing.

**Which version of the rules counts.** It is the one of the default branch. A pull request that changes the rules is judged with the ones from before, and the [final check](#end-with-a-final-check) names each change. Nothing in the branch of a fork is an instruction. The tool of an agent can still read the files of a branch by itself. Ducky tells the agent to ignore them, and cannot prevent it.

Work that started, and starts that you approved, keep the prompts that they had before this update.

### Find an agent in Orca and Paseo

Ducky gives a name to each agent that it starts, so that you find it in the list of its tool. In Orca, this is the name of its tab. The task comes first, then the bot:

| The agent works on                 | Its name                         |
| ---------------------------------- | -------------------------------- |
| A GitHub issue                     | **#137 · Reviewer**              |
| An Asana task                      | **Add a dark theme… · Reviewer** |
| A pull request without a task      | **PR #138 · Reviewer**           |
| The repair of a broken main branch | **Fix main · Implementer**       |
| A [project](#talk-about-a-project) | **Chief of Staff**               |

- The title of an Asana task ends after 24 characters at most, at the end of a word.
- An agent without a bot has what it does in place of the bot, such as **#137 · Fix CI**.
- A message to an agent does not change its name. The author that fixes the findings keeps the one that it got first.
- Two agents of the same bot on the same task have the same name.
- The prompt says nothing about the name, and the agent gets no message about it.

If the tool cannot set the name, such as an older version of Orca, the agent still starts and its workflow goes on. The panel of the agent then says that its name was not set, and which title to look for.

Agents that exist already keep their name. For the conversation of a teammate, you can [change it](#give-a-conversation-the-name-of-its-teammate).

### Start a task with a design

For a task that needs thought, a bot first writes a short tech design. Nothing is built before its approval, and the bot that builds the task follows exactly the version that was approved. You approve it, or the [Chief of Staff](#choose-who-approves-a-design) does. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks), with **Plan the meals of a week**.

To start:

1. Open a task, choose **Start**, or **New agent** under **More**, and choose the bot that builds it. It must write code from a task, such as an **Implementer** that writes the code.
2. Turn on **Start with a design**. It is already on if the workflow has a bot in its line [**Design**](#start-each-task-with-a-design), and you can turn it off for this task. Below, you see who writes the design, who approves it, and who builds from it. If the project has no **Architect**, choose **Create a bot**. The form keeps what you wrote. If it has several, choose one.
3. Under **Which direction should Sage take?**, where Sage is the name of your bot, write the approach that you expect or one to avoid. You can leave it empty. The bot then compares two approaches and recommends one. If you turn the switch off, the form gives back what you wrote before.
4. Choose **Start Sage**. The two bots work in the same worktree, one after the other, so they need the same tool. If they do not have it, the form says so, and **Details** changes one of them for this time. With **Start later** in **Details**, the start [waits](#plan-an-agent-for-later) like any other. Its card says who writes the design and who approves it.

The task says **Writing the design**. When the design is ready and you approve it, the task is in **Needs you** with **Design to review**, and you receive one notification. If the Chief of Staff approves it, the task says **Chief of Staff reads the design**, and you hear of it only if you have to decide. If the bot has a question, the [Chief of Staff can answer it](#let-the-chief-of-staff-answer-a-blocked-agent), and the bot then goes on in the same conversation. If the Chief of Staff leaves a question to you, or cannot look, the task is in **Needs you** with the question and a field, and you answer there. If you are the one who answers in this project, answer in Paseo or Orca.

A design has two parts:

- **The first part is for the one who approves.** It is about one page, with the problem, the approach and the questions to decide.
- **The second part is for the bot that writes the code.** It has where to look first, the files to change, the shape of the data, the steps, the parts that do not depend on each other, the tests to write, how to check the result, and what not to change. Select **Read the steps for the builder** to see it.

To review, open the task and choose **Read the design**. This opens the line **Design**:

- It shows the latest text of the file and its path. If the first part has more than 500 words, it says how many. You can still approve it.
- **Ask for changes** sends your words to the bot that wrote the design. It changes the file, and the new version waits for an approval again.
- To change the design, edit the file, or ask the bot in its conversation. With Orca, **Open the file in Orca** opens it on your Mac. With Paseo, open the bot, or choose **Copy the path**. While the bot works, you cannot approve.
- **Copy the text** also works on a paired device. Share the design with your team as you like. Ducky never posts or sends it.
- **Ask for a second opinion** lets [another bot look for problems](#ask-for-a-second-opinion) first. You never need it.
- **Approve and start Cook** starts the builder with the text on screen. You can choose it at any time, also while the Chief of Staff reads the design. The first decision counts, and the builder starts once. If the file changed since the page showed it, nothing starts and you see the new version.
- **Stop here** ends the design, and the builder does not start.
- If the bot ended without a file that Ducky can show, the task says **No design** and why. Open the bot, start the builder without a design, or stop. Without a design, the builder gets the direction that you wrote.
- If the run of the bot failed, the task says **Design failed**. Its design may not be complete.
- If something prevents the start, the page says what. For example, the bot changed another file or made a commit. The page also names the other files that Git ignores in the worktree, except those that your main checkout has too.

The builder, the next steps and the settings are those that you chose at the start. If you changed or deleted one of these bots since, the page says so before you approve. The builder first gets the latest default branch, except in a step that [starts from the code of another one](#what-a-step-can-wait-for), where it keeps the start of the designer. Then it reads the design. It follows the design, with its own model and its own instructions. The order of two steps counts only when one needs the other. The design comes before the usual [instructions or skill](#choose-how-the-bots-work) of the bot: it does not compare approaches again. These instructions help it to build and to check the work. The design can have the section **Where to look**, which says what the Architect already read and found.

Your project, or else the harness of the bot, decides [how the builder shares its work](#let-a-project-say-how-the-bots-work). Helper agents can write independent parts at the same time. This can use more tokens. A helper never pushes, merges or posts. The builder is responsible for the whole work: it stays one task, with one branch, one review and one pull request, and the findings of the review go to the builder. With Ducky's own instructions, independent parts can go to helpers, and the builder checks the whole result.

The builder can make a small choice that the design does not cover, and names it in the pull request. The [workflow](#let-the-bots-continue-the-work-of-each-other) then continues as usual. Its 14 days start with the builder.

After the approval, Ducky keeps a copy. Choose **Read the approved design** under **Design** in the task, also when its worktree is gone. If the file changes, the task says **Design changed**. **Approve this version** replaces the copy, once the Architect is done. The builder is not told about it. The lines **Design** and **History** say who approved, when and why. If you later stop a new design of the same task, you can still read the one that you approved.

The design is a Markdown file in the folder `specs` of the worktree. Its name comes from the task. Git ignores it, so it is not in the pull request. If your project does not ignore it yet, Ducky adds a rule to the local file `.git/info/exclude`, and never changes `.gitignore`. [**Worktrees**](#find-forgotten-work-and-clean-up-worktrees) keeps the worktree while its design, or a later change of it, waits for you.

To change the format of the designs of a project:

1. Open the project, choose **Team**, then the **Architect**, then **Change**.
2. Edit **Format of the design**. It starts with a format of two parts: one page for the one who approves, then the steps for the bot that writes the code. A format that you changed stays as it is. If it is from before Ducky had the second part, the form says that it has no steps for the builder, and **Add the steps for the builder** adds them after your text. If your format already has these steps but not the section **Where to look**, add it yourself.
3. Choose **Save bot**. The new format applies to the next designs. If it is too long for the prompt, the form says by how much and does not save it. **Use the default format** brings the first one back.

In a run without a project, a bot does not write a file. **Write the design** then answers in its conversation.

### Split a big task into sub tasks

A task with many success criteria often gives one huge pull request that nobody can review. Ducky can first split it into 2 to 5 sub tasks. You approve the split once. Then each sub task gets its own agent, its own review and its own pull request, and the next one starts after the merge. The sub tasks exist only in Ducky: your task list gets no new task. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/letters/tasks), with **Send a letter by post** and **Keep the old letters in folders**.

**When to split.** Split a task with many criteria, or one that touches several areas of the product. Do not split one change that only works as a whole. The Architect can also say that one task is enough.

1. Open the task, choose **Start** and the bot that writes the code, as for any task.
2. Turn on **Refine first**. It is already on if the task has 20 success criteria or more, and the form says how many. You can turn it off for this task. A task with open subtasks, an agent that already exists and a later start do not have it. If the project has no **Assistant** or no **Architect**, choose **Create a bot**.
3. Choose **Start**. The **Assistant** reads the task and the code, and changes nothing. If something can only be answered by you, the task is in **Needs you** with **Questions about the task**: three at most, each with choices and a recommendation.
4. The **Architect** writes the sub tasks. The task is then in **Needs you** with **Split to approve**. Open it to read the goal, the criteria and what is not included in each one. The numbers say which criteria of the whole task each one is about.
5. Change what you want: **Move up**, **Move down**, **Change**, **Join with the next** and **Remove**. In **Change**, you can also ask for a design before the code of one sub task, if the project has a bot for it. If no sub task has a criterion any more, the page names it. **Ask for another split** sends your words to the Architect.
6. Choose **Approve**. The first sub task starts. **Do not split** starts the whole task with one agent instead, which gets what the Assistant found. If the Architect says that one task is enough, nothing starts before you choose **Start as one task**.

The task then shows how many are done, such as **2 of 4 done**, and a line for each sub task with its agent, its pull request and its time. Select one to see its own steps, or **What it does** for its text. The [workflow](#let-the-bots-continue-the-work-of-each-other) and the one who merges are the same as for the whole task. Two sub tasks run at the same time only if the Architect says why they change different code.

- **A sub task that did not start** can still change, also while others work. The agents of the others that did not start get the new text too. One that started keeps its text.
- **If one needs you**, choose **Try again** or **Leave out**. The next ones go on without the one that you leave out.
- **If one needs no change**, choose **Done** on its result. The next one can then start.
- **If the task changes in your list**, nothing new starts before you choose **Go on as planned**. The sub tasks keep their text.
- **Stop** starts nothing new. An agent at work ends its turn, and nothing follows it. The pull requests that are open stay open.
- **At the end**, Ducky compares the merged work with the criteria of the whole task, as for a [task that needs no pull request](#complete-a-task-that-needs-no-pull-request). If something is missing, it asks you, and no agent starts again by itself. The pull request of a sub task never closes your task.

A sub task counts in [the agents at the same time](#choose-how-many-agents-run-at-the-same-time), and waits for an account like other work.

**To stop the suggestion in a project**, open **Workflow**, then the line **Code**, and choose **Only when you turn it on**. **Refine first** is then off for each task until you turn it on.

### Start each task with a design

You can choose once that every task of a project starts with a design. It does not matter who starts the task: you in the form, a planned agent, or a step of a plan of the Chief of Staff.

1. Open the project, choose **Workflow**, open the line **Design** and choose an **Architect**. This step takes one bot. It is on **Nobody** at first, and each task then starts with the code.
2. Turn the workflow on. While it is off, as it is at first, each task starts with the code.
3. Under **Who approves the design?**, look at [who approves](#choose-who-approves-a-design).
4. If the Architect and a bot that writes the code do not use the same tool, the line says **Cannot work** and why. Change the tool of one of them, because they work in the same worktree.

- The steps of a task then show the design and its approval before the code, with the bot of each one. They are in the line **Design** until the code starts, and then in the line **Steps**.
- In the form, turn **Start with a design** off for a task that does not need one. The task then says **Without a design** and why.
- The Chief of Staff can leave out the design of a small task in [its plan](#read-change-and-approve-a-plan), with a reason.
- A task that waits for this one waits for its code or its merge. The end of the design does not count.
- The bot of the design and the one that reads it count in [the agents at the same time](#choose-how-many-agents-run-at-the-same-time) and wait for [an account that is almost used](#wait-for-an-account-that-is-almost-used), like other work.
- The line is in [each team](#set-up-your-team-once) too. Each project chooses who approves.
- A change applies to the next tasks. One that already started keeps its steps.

**Use a strong model for the design, and a cheaper one for the code.** The second part of a design leaves few choices open, so the bot that follows it can have a weaker model. Give the **Architect** your best model and a high reasoning level, and give the **Implementer** a cheaper model. Each bot keeps its own model, and Ducky never changes it. Then look at [the costs with and without a design](#see-what-the-work-costs) to know if it helps in your project. Nobody can promise that it does.

### Choose who approves a design

In **Workflow**, the line **Design** has **Who approves the design?** once an Architect is there. Until you choose, it is the **Chief of Staff** if the project has one, and **You** otherwise. The page shows which one applies. It does not depend on [**Who merges?**](#let-ducky-merge). While the workflow is off, you approve.

The Chief of Staff reads the task, the design and the code that the design is about. It runs no test, no build and nothing else of the project. It answers the open questions of the design itself. Then it gives one answer with its reason:

- **Approve** starts the builder.
- **Ask for changes** sends its message to the bot that wrote the design. It can do this twice for one design. After that, it approves or asks you.
- **Ask you** puts the design in **Needs you**, with its question and what it suggests. It asks only for [the reasons of a final check](#end-with-a-final-check).

You stay in control:

- An approval is for the exact version that it read. If the file changed since, it reads the new one.
- You can open the design, approve it or stop it at any time.
- If it fails or gives no answer, the design comes to you. Nothing is built without an approval.
- If you delete it, you approve again, and the designs that wait come to you.

Choose **You, then the Chief of Staff** if a design must not wait for a day. You then have 4 hours for each version, and the card of the task shows until when. After that, the Chief of Staff reads it, as above. You can still approve it while it reads. A task that somebody else wrote always waits for you.

A question of the Chief of Staff about a design can also go on [without you](#when-you-do-not-answer-the-chief-of-staff).

### When a design cannot work

The bot that writes the code can find that the design cannot work. It then stops and says why. Ducky sends this to the bot that wrote the design, which changes it. After a new approval, the same agent gets the new version and continues. If the bot that changes the design has a question, it asks [as for a new design](#start-a-task-with-a-design), and the other agent waits.

This happens at most twice for a task. Then the task needs you, with **Design cannot work**. It also needs you at once if the bot that wrote the design cannot get the message. Answer the agent that writes the code yourself.

### When a design takes too long

A design needs you, and says why, in these cases:

- The bot that writes it, the teammate with the second opinion or the Chief of Staff does not end in 4 hours. This is also the case after you answered it in its tool.
- Ducky cannot check the design for 4 hours.
- A start or a message waits for a [free place](#choose-how-many-agents-run-at-the-same-time) for 24 hours.

The time that waits for you does not count. The same is true for a pause, for **Start planned agents**, for [an account](#wait-for-an-account-that-is-almost-used) and for [a missing tool](#when-a-tool-is-missing). If the bot that writes the design ends later, the design goes on by itself.

### Ask for a second opinion

Before you approve a design, another bot can challenge it. This is useful when a mistake would cost a lot, for example in a data format, a public API or a change that is hard to undo. For a small design, reading it yourself is enough. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks), with **Plan the meals of a week**.

1. In the design, choose **Ask for a second opinion**. The form shows each **Challenger** of the project. If there is none, choose **Create a bot**.
2. Choose **Start Critic**, where Critic is the name of your bot. Nothing starts before. It works in the worktree of the design, so it needs the same tool as the Architect. It cannot be planned for later.
3. Read **Second opinion** below the design. It has at most five points, the most serious first. Each one says what goes wrong, in which case, and what to change. If the bot found nothing serious, it says so.

- The bot reads the version of the design that the page showed. It changes no code and does not change the design.
- While it works, you cannot approve, because the builder needs the same worktree. Choose **Stop Critic** to end it. If it fails or gives no opinion, the page says why, and you can approve or ask again.
- **Send to Sage** first shows the message, then sends it to the Architect. Sage changes the design, or says in its conversation why it does not follow a point. You can send an opinion once. If Sage cannot take a message, the page says why. **Copy the opinion** always works.
- If the design changed since, the page says that the opinion is about an earlier version. You can then ask for a new one. The page shows only the last one.
- The opinion is a file next to the design, with the same rules. It is not in the pull request, and Ducky never shares it.

### Review the architecture

On a pull request, an **Architect** reviews three parts: the architecture, the simplicity and the documentation. Its method is in the prompt, so it needs no instructions. Ducky suggests this bot in a project without one. Choose **Review architecture** on a pull request, or add the bot to the [workflow](#let-the-bots-continue-the-work-of-each-other). Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/songs/tasks/example%2Fsongs%2368).

| Part              | What it reports                                                                                                          | At most |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ | ------- |
| **Architecture**  | What departs from the approved design or from the written rules of the project. The most serious first.                  | 5       |
| **Simplicity**    | Code that can go: a duplicate, unused code, a layer with one use, or an option that nobody asked for. The largest first. | 3       |
| **Documentation** | A text that the change makes wrong, then what a user or a developer misses. One finding for each file, none about style. | 5       |

Each finding shows its part. A secret does not count in the limit. The agent keeps the findings over a limit in its answer. In a workflow, its [report](#read-the-reports-of-the-bots) also says how many it left out for each part.

It never proposes to remove a behaviour that the task asks for, the handling of an error, a security or accessibility rule, or the only test of a behaviour. Each finding about simplicity says what to remove, what to use instead and about how many lines go away.

**When another bot has a part.** In a workflow with a **Simplifier**, the Architect leaves the simplicity to it. With a **Documenter**, it leaves the documentation. If you leave one of them out for a task, the Architect reviews its part there. A bot that its [rule](#skip-a-reviewer-that-the-change-does-not-need) skips keeps its part, so nobody reviews that part for this pull request. You often need only the Architect. **Workflow** then says which parts it also reviews, and one button takes the other bots out of the reviews. They stay in the team.

- Keep a [Simplifier](#simplify-code) when each removal must be tried before it is reported. The Architect does not run the code. The bot that corrects its finding runs the checks after the removal, and refuses the finding if one fails.
- Keep a [Documenter](#write-and-review-the-documentation) in a project whose main product is its documentation.

With both, the Architect reviews only the architecture. It then starts only for a task with a design, unless you choose otherwise when you start the task. In every other workflow, it also reviews a task without a design.

For the architecture, it reports only these problems, when the pull request adds them:

- The code departs from the approved design, and the description of the pull request does not say so.
- The code breaks a written rule. The rules come from the default branch. If the pull request changes a rule, the agent reports it only when neither the task nor the design mentions that change.
- The pull request changes a public API, a saved data format or a dependency, and neither the task nor the design mentions it.
- The same data or the same decision now has two owners that can disagree.

Each finding names the rule or what was agreed, and one consequence. The agent does not run the code of the pull request, and leaves bugs, speed and missing tests to the other reviewers. It can [post its findings on GitHub](#post-the-review-on-github). Older problems and preferences without a rule stay in its answer. Without a finding, it posts nothing and says what it checked.

The design stays private:

- The agent reads exactly the version that you or the Chief of Staff approved last, also if the file changed since or its worktree is gone. Ducky puts this copy in the local Git data of the project, where no branch has it, so it is never pushed. No other reviewer receives the design.
- A comment on GitHub describes the problem in other words. It never quotes the design, names its file or says where it is.
- If the agent cannot get the design, it checks the other points. **Design** in the task then says that the design was not checked.

### Improve and review performance

An **Optimizer** measures, and does two things. Its method is in the prompts, so it needs no instructions. Ducky does not suggest this bot. Create it with **New bot** when you want it.

- **Improve performance** starts from a task or a pull request, and can change code. The agent first reproduces the slowdown and measures it. If it cannot reproduce it, it changes nothing. It changes one thing at a time, and keeps a change only if the gain is larger than the noise between runs. It reports the value before, the value after, the range of the runs and the command, also in the pull request.
- **Review performance** needs a pull request and leaves its code unchanged. The agent compares the pull request with its base branch. It reports only a slowdown that it measured or counted, with the number. It keeps a suspicion without proof in its own answer. It can [post its findings on GitHub](#post-the-review-on-github).

Several agents often work on your Mac at the same time, so times vary. The agents alternate at least 5 runs of each side, and say if the computer was busy. When times are not reliable, they count work, such as requests or files read.

Add instructions to the bot for what is special to the project, such as the command that measures it. They come after the method. **See the full prompts** shows both.

### Simplify code

A **Simplifier** finds the code that can go for the same result. Its method is in the prompts, so it needs no instructions. Ducky does not suggest this bot, because an [Architect](#review-the-architecture) also reviews the simplicity. Create it with **New bot** when each removal must be tried before it is reported, or to simplify existing code.

On a task, it simplifies existing code. It keeps the behaviour, tries each removal with the checks of the project and keeps only what is proven.

On a pull request, it only reports, and the author removes:

- The agent reads the task and the description first, to know what was asked. It looks only at code that the pull request adds, or that it makes useless.
- It tries each simplification in a temporary copy, and runs the checks of the project there. It reports one only if the checks pass, the product behaves the same and there is less code. If the checks cannot run, or already fail, it posts nothing and says why.
- It never proposes to remove a behaviour that the task asks for, the handling of an error, a security or accessibility rule, or the only test of a behaviour.
- It can [post its findings on GitHub](#post-the-review-on-github), at most five, the largest first. Each says what to remove, what to use instead and about how many lines go away. A finding of fewer than 10 lines stays in its answer, unless it removes a dependency. So does an idea that it did not try, or whose checks failed.
- It runs the code of the pull request, so Ducky refuses to start it on one from a fork.

### Test a pull request

A **Tester** uses the product before you merge. Ducky does not suggest this bot. Create it with **New bot**, then choose **Test PR** on a pull request, or add the bot to the [workflow](#let-the-bots-continue-the-work-of-each-other).

- The agent takes the success criteria from the task. Without a task, it takes them from the issue that the pull request closes, then from the description of the pull request. It tries each one, then the main failure and limit of the change. Passing tests alone do not count.
- It reports a failure only after it saw it twice from a clean start. Each finding has the steps, what happens and what should happen. It leaves the code unchanged, and can [post its findings on GitHub](#post-the-review-on-github).
- Its answer lists every criterion as passed, failed or not tested, with how it tried it.

The project must explain how to start the app with test data, in a separate copy and on a free port. If its own instructions for agents do not, write it in the instructions of the bot. The agent must never use the copy that you run, a real account or production data. It stops what it started and deletes its temporary files.

If the app does not start, or if a criterion cannot be tried, the agent says so in its answer. If it posts on GitHub, its review also has one sentence with the number of criteria that were not tested and the reason, even without a finding. There is nothing to fix for it. If every criterion passes and it found nothing else, it posts nothing.

The agent runs the code of the pull request, so a pull request from a fork has no **Test PR** button, and Ducky refuses the start.

#### See what a pull request changes on screen

When a change is visible, the Tester takes screenshots before and after it. You see them in Ducky without running the branch. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks).

- The task has them in the line **Screens**. The panel of the pull request has them under **What changed on screen**. **Before** is the base branch. The images appear when the agent of the test ends. For work that the bots [review in Ducky](#review-in-ducky-before-the-pull-request), they are there before the pull request opens.
- Select an image to open it in full size. The arrow keys **←** and **→** show **Before** and **After** at the same place.
- The card of a task that you can merge and the confirmation of a [merge](#merge-a-pull-request) show the first pair. A button such as **See all 2 pairs** opens the others.
- Each group names its commit. After a new commit, it says that the images are from an earlier version, until the next test that takes images replaces them. A test that a final check asked for only replaces the images with the same title and size, and keeps the others.
- In a [workflow](#let-the-bots-continue-the-work-of-each-other), the Tester can also leave one video, if the project says how to record the screen. Elsewhere, the instructions of the bot must ask for it. It is below the images. It never starts by itself. A new video replaces it.
- A [final check](#end-with-a-final-check) can look at the images too. It cannot see a video.

The agent takes each changed screen in the sizes that [your project supports](#let-a-project-say-how-the-bots-work), or else on a wide screen and on a phone, with the same test data. Each test gives six pairs at most, the most important first, and Ducky keeps twelve at most with those that a final check asked for. If nothing visible changes, there is no image, and the answer of the agent says why. If an image is missing, the test goes on, and the pair says what is missing.

Ducky shows only its own copies, so they stay when you remove the worktree. It copies only real PNG and JPEG files of 5 MB at most, and one whole MP4 or WebM video of 30 seconds and 20 MB at most. It says why it left out a video, also in the line **Proof**, and nothing stops. It never puts them on GitHub. It deletes them 30 days after the pull request is merged or closed. Without a pull request, they stay until the workflow is over and the test is 30 days old. If you remove the project from Ducky, it deletes them 30 days after the test. They are in `projects-screenshots.sqlite` next to the database, and the [daily copies](#restore-the-database) do not have them.

The agent needs a way to take an image. If the project does not explain one, write it in the instructions of the bot, for example:

- **A web page.** "Start the app with `npm run demo -- --port <free port>`. Take the images with Playwright, 1280 pixels wide and 390 pixels wide."
- **An Android app.** "Start the emulator `Pixel_9`, install the debug build and sign in with the test account of the README. Take the images with `adb exec-out screencap -p`. There is no wide screen."

A video needs its own way. Without one, the agent leaves no video:

- **A web page.** "Record the steps with `recordVideo` of Playwright, 1280 pixels wide. Close the page, then copy the file to `ducky-screenshots/1-<title>.webm`."
- **An Android app.** "Record the steps with `adb shell screenrecord --time-limit 30 /sdcard/steps.mp4`, then copy the file with `adb pull` to `ducky-screenshots/1-<title>.mp4`."

### Check the tests of a pull request

A **Tester** can also check if the tests of a change would notice a bug. It adds small bugs to a temporary copy of the change, one at a time, and looks if a test fails. Create the bot with **New bot**, then choose **Check tests** on a pull request. In the [workflow](#let-the-bots-continue-the-work-of-each-other), select the Tester as a reviewer and choose **Check the tests** under **What does it do?**. Until you do, a Tester tests the change, as before.

In a workflow, one bot does one review for each task. To test the change and check its tests, create two Testers.

It is worth its time when a wrong result costs a lot and is hard to see, such as in a calculation, a right of access or the deletion of data. It can take 30 minutes, and each bug runs tests on your Mac. For small changes, use [a rule](#skip-a-reviewer-that-the-change-does-not-need) so that it reviews only the files that matter.

- The agent first runs the tests of the change as they are. If they fail or cannot run, it stops and says so. It installs nothing, so the project must explain how to run its tests in a new worktree.
- It then adds 10 bugs at most to the changed lines, the most harmful first, and runs only the tests about this code. If the project already has a tool for this, it uses it. After 30 minutes, it stops and says how many bugs it did not try.
- A bug is caught only if a test fails because of it. If no test fails, the agent shows that the bug really changes the result. Otherwise, it leaves the bug out.
- Each bug that no test caught is one finding, a missing test. The author adds or corrects the test, and changes neither the code nor another test to make it pass. The agent can [post its findings on GitHub](#post-the-review-on-github).
- The task shows a number such as **8 of 10 bugs caught** as the state of the step. The [report](#read-the-reports-of-the-bots) lists each bug with the test that caught it. A [final check](#end-with-a-final-check) reads both.

Ten caught bugs do not prove that the code is right. They only show that the tests notice these ten. The number also says nothing about code that the pull request did not change, and Ducky never holds back a merge because of it.

If the tests could not be checked, the task says **Tests not checked**. If the agent posts on GitHub, its review has one sentence about it, even without a finding. If only documentation, settings or tests of something else changed, there is **Nothing to break**, and it posts nothing.

The agent uses only test data, a separate copy and a free port, and never the copy that you run, a real account or production data. The bugs stay in the temporary copy. The prompt forbids to commit, push or post one, and the agent checks at the end that its worktree has no change. It runs the code of the pull request, so a pull request from a fork has no **Check tests** button, and Ducky refuses the start.

### Review the interface

A **Designer** looks at the screens that a pull request changes. Before you merge, it finds what does not look or behave like the rest of the screen and the rest of the app. Its method is in the prompt, so it needs no instructions. Ducky does not suggest this bot. Create it with **New bot**, then choose **Review interface** on a pull request, or add the bot to the [workflow](#let-the-bots-continue-the-work-of-each-other). There, its rule can [limit it to the files of the interface](#skip-a-reviewer-that-the-change-does-not-need).

It does not write the technical design of a task. That is the work of an [Architect](#start-a-task-with-a-design).

- The agent reads the task and the rules of the project about its interface. It starts the app and looks at each changed screen before and after the change, in the sizes that [your project supports](#let-a-project-say-how-the-bots-work), or else on a wide screen and at phone size, with the same data. It compares it with the rest of the same screen, and with one or two other screens that show the same kind of thing.
- It checks the components, colours, sizes, spaces and icons, the place and the words of each action, the empty, loading, error and disabled states, and long text. If the app supports them, it also checks the light and dark themes, the keyboard and the contrast.
- Each finding names the screen, what is different, an example that shows the right way, and a correction. Without such an example, it is a matter of taste, and the agent leaves it out. A problem that is also on the base branch stays in its answer.
- It leaves the code unchanged, and can [post its findings on GitHub](#post-the-review-on-github). The success criteria are for the [Tester](#test-a-pull-request), and bugs and missing tests for the Reviewer.
- Its answer lists the screens, sizes and themes that it saw, the screens that it compared them with, the design that it used, and what it did not see.

If the app does not start, or if a changed screen cannot be seen, the agent says so in its answer. If it posts on GitHub, its review also has one sentence about it, even without a finding. There is nothing to fix for it. If nothing visible changed, the agent starts nothing, posts nothing and says so in its answer.

The agent follows the same safety rules as the [Tester](#test-a-pull-request): test data, a separate copy and a free port, and never the copy that you run, a real account or production data. It runs the code of the pull request, so a pull request from a fork has no **Review interface** button, and Ducky refuses the start. Its images are not in the line **Screens** of the task, which has only those of the Tester.

Write these things in the instructions of the project for its agents, or in those of the bot:

- **How to start the app** with test data, in a separate copy and on a free port, and how to take an image of it.
- **Where the rules of the interface are**, such as a page about its components or the address of its design system.

#### Compare with a design

The [sample project](http://127.0.0.1:4179/?demo#projects/browser/tasks/1004) has such a review, on **Add shortcuts to the downloads screen**.

If the task, the pull request, the [approved design](#start-a-task-with-a-design) or the instructions name a design, for example in Figma, the agent opens it and compares the change with it. It opens only this design, and changes and comments nothing there.

**The design tool is connected in the agent, not in Ducky.** Connect it in the tool of the bot, such as Claude or Codex, for example with the MCP server of Figma, for the account that the bot uses. Ducky cannot see if it is there. Without a tool that can open the design, the agent compares with the app only. Its answer says which design it did not see, and why.

If the design and the rest of the app do not agree, the answer of the agent says so, and you choose. It is not a finding for the author. A comment on GitHub has no image, address or text of a design that is not already public there.

These are rules in a prompt, not a wall. Ducky cannot stop an agent that does not follow them.

### Write and review the documentation

A **Documenter** finds where the documentation of the project is, and follows its rules and its style. It checks each sentence and each command against the code. Its method is in the prompts, so it needs no instructions. Ducky does not suggest this bot, because an [Architect](#review-the-architecture) also reviews the documentation. Create it with **New bot** when the main product of the project is its documentation, or to write and update it.

- **Write the documentation** starts from a task. The agent corrects a text that exists before it adds a new one, and changes only documentation. If the code looks wrong, it says so and does not change it.
- **Review the documentation** needs a pull request and changes nothing. Each finding names the file, the text and the correction. If nothing has to change, the agent says so. It can [post its findings on GitHub](#post-the-review-on-github).
- **Update the documentation** corrects the documentation of a pull request, then commits and pushes the corrections to its branch. Ducky requires a branch in the same repository.

In a [workflow](#let-the-bots-continue-the-work-of-each-other), a Documenter reviews. Its findings go to the author with those of the other reviewers, in the same message.

### Review and fix the security

A **Guardian** is the security expert of a project. It finds a security problem of a pull request before you merge, looks for problems in the code that exists, or fixes one. Its method is in the prompts, so it needs no instructions. Ducky does not suggest this bot. Create it with **New bot** when you want it.

**A review by a bot does not replace a review by an expert.** It can miss a problem. When a mistake would cost a lot, for example with payments or health data, ask a person who knows security.

- **Review the security** needs a pull request and changes nothing. The agent reports only what the pull request adds, or what it makes easier to use. It looks at who can do what, at data that comes from outside, at secrets and private data, at new dependencies and at the rights of the CI. Choose **Review security** on a pull request, or add the bot to the [workflow](#let-the-bots-continue-the-work-of-each-other).
- **Look for security problems** starts from a task and changes nothing. Say in the task which part of the code to read. Without this, the agent starts with what can be reached from outside. It says what it read and what it did not read. It creates no issue and posts nothing itself, so you decide what becomes a task. Its result can still become a comment on the task it started from. See [when Ducky closes an issue](#complete-a-task-that-needs-no-pull-request).
- **Fix a security problem** starts from a task and can change code. The agent first shows the problem with a test that fails, or says why it cannot. It makes the smallest correction, and shows that the test passes. Then it looks for the same problem in the rest of the code.

Each problem is **High**, **Medium** or **Low**, with the highest first. It says who can use it, how the data gets there, what this person gets and how to correct it. If one of these is missing, it is only a suspicion, and it stays in the answer of the agent. A review also says what the agent checked and what it could not check. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/browser/tasks/1004), on **Add shortcuts to the downloads screen**.

#### What is never public

The review can [post its findings on GitHub](#post-the-review-on-github). These things stay out of its comments:

- **The value of a secret, or private data.** The comment names only the file, the line and the kind of secret.
- **How to use the problem, on a public repository.** The comment says what is wrong and how to correct it. The rest is in the answer of the agent.
- **A problem that is already in the default branch.** It is only in the answer of the agent, also when the pull request makes it easier to use. The agent has the label **Needs you**, in the panel of its task and in the list **Needs you** of its project, also when its workflow is ready or its pull request is merged. The label is also there when the agent did not say if there is such a problem, or when Ducky could not read its answer twice. The panel says which. It goes away when you read the answer in Paseo or Orca, or choose **Mark as finished**.

A Guardian that fixes a problem follows the same rules in its commits and its pull request.

#### A secret that was pushed

Someone can already have copied a secret that was pushed, such as a key or a password. To remove it from the code is not enough. Replace it where it comes from, so that the old one does not work any more.

The author removes it from the code, answers the comment with **Fixed in** and the commit, and leaves the comment open. Replace the secret, then resolve the comment on GitHub. Until then, Ducky does not [merge](#let-ducky-merge) this pull request by itself.

When the bots [review in Ducky first](#a-secret-in-a-commit), the pull request waits until you replaced the secret.

#### Where it tries things

- The agent tries a problem only on your Mac, in a temporary copy with false data. It deletes the copy at the end.
- It never tries on a running product, on an address outside of your Mac, or with a real account, key or person. It sends neither the code nor its problems to an outside service.
- It uses only the security commands that the project already has, and installs nothing.
- It can review a pull request from a fork. It then only reads, and runs none of its code.

These are rules in a prompt, not a wall. The agent runs on your Mac with your rights, and Ducky cannot stop one that does not follow them.

### Post the review on GitHub

An **Architect**, **Optimizer**, **Simplifier**, **Reviewer**, **Tester**, **Designer**, **Documenter** or **Guardian** has **Post the review on GitHub**, which lets its agents publish their findings. It changes only their reviews. It is off for a new bot. You can also change it once, under **Details**. The bot and the form show the GitHub account that will post, and who can read the comments. Other people see your name. If the account or the visibility of the repository changed since then, nothing starts.

- The agent sends one review, with a comment on the line of each finding. If the project corrects only [bugs and missing tests](#choose-what-the-author-corrects), the improvements are in the text of the review instead. It never approves or requests changes. If the PR has a new commit, it posts nothing. Without a finding, it posts something only after [a test that could not try everything](#test-a-pull-request), [a check of the tests that was not possible](#check-the-tests-of-a-pull-request), or [a review of the interface that could not see everything](#review-the-interface).
- A comment starts with a type such as `fix(tasks):` and ends with 🤖. A robot comment is one that your account wrote and that ends with 🤖. Before the 🤖, it has a mark that GitHub does not show, so that Ducky knows [which bot wrote it](#see-what-each-bot-brings).
- A new review leaves out what an open comment already says.
- A task and a PR show the number of unresolved comments, from anyone. **Address feedback** appears in the task, under **Pull requests**, when there is at least one, or when changes are requested. **Comments not read** means that Ducky could not count them.

A task whose bots [review in Ducky first](#review-in-ducky-before-the-pull-request) does not use this setting, and nothing is posted.

Ducky itself posts nothing on a pull request. The agent posts with `gh`, because its prompt allows it. Check its result, since Ducky cannot enforce these rules.

### Plan an agent for later

In the **New agent** form of a project, open **Details** and choose **Start later** to prepare an agent now and let Ducky start it when other work is finished. Choose one condition.

- **An agent finishes.** It opened a pull request, or it says that [its work is done](#complete-a-task-that-needs-no-pull-request). An agent that asks you something did not finish. One that writes code and ends without a pull request or an answer did not either, so the planned agent waits. One that [evaluates an idea](#evaluate-an-idea-before-you-build-it) finished only when it answers **Do it**, when you start the work, or when the task is completed. After another decision, the planned agent waits. When an agent got several tasks, its last one counts. Ducky cannot know if its result is good.
- **A pull request is merged**, into the default branch of the project's repository.
- **A task is completed.** An issue that is closed as not planned does not count.

You then stay on the page where you were, and a message says what the agent waits for.

To find the planned agents, open the home page, **Overview**, from the sidebar. The page of a project shows only those that did not start, under **Needs you**. Select one to see its settings and its prompt. One that needs you opens [its task](#see-where-a-task-is), with the same choices in the card. You can start it now, change it or cancel it. A change also leaves you on the same page. You can plan as many as you want.

A planned agent is also on its task. One for a pull request is on each task of that pull request. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks), with **Send the shopping list to a phone**.

- The list of tasks says **Cook is planned** and what Cook waits for, or **Cook did not start** and why. **Cook may have started** means that the start is not confirmed.
- The task shows each planned agent, with who continues after it and what you do yourself. It is in the card, or under **Agents** when the card has something else. **Start now**, **Change** and **Cancel plan** are there too. After **Change**, you come back to the task. **See the prompt** shows what you approved.
- If something holds the start back, such as the switch below, a tool that does not answer or no room for another agent, the card says what.
- A step of a [plan of the Chief of Staff](#let-a-chief-of-staff-propose-a-plan) that you approved is on its task in the same way, until it starts. **Open the plan** goes to the plan in the tab **Tasks**, and the line **Plan** says why the task is in it. If the step needs you, you can try it again or leave it out in both places.
- To start one more agent on that task, choose **More**, then **Start another agent**. The form says who is already planned. If you plan an agent while somebody works on the task, the form says that Ducky asks you again when it is time to start.
- The panel of what a planned agent waits for says who starts after it. A task says it under **Linked tasks**. The confirmation of a [merge](#merge-a-pull-request) does too.

Ducky checks the conditions every minute while your Mac is awake, even without an open page, and a few seconds after the agent that a plan waits for ends. It first gets the default branch from GitHub, so the new worktree has the latest merge. Then it starts the agent with the account, model, reasoning and prompt that you approved. An agent also waits when [too many agents run at the same time](#choose-how-many-agents-run-at-the-same-time). Its card then says which limit it is, and links to the setting. It waits in the same way for [an account that is almost used](#wait-for-an-account-that-is-almost-used).

#### When somebody already works on the task

Ducky never starts a planned agent on a task where somebody already works, unless you decide it. The agent moves to **Needs you** and asks for your choice. Its card says who works there. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks), with **Rate a recipe with stars**.

- **Wait until it is finished** starts it by itself when nobody works on the task any more. It does not ask again.
- **Start it anyway** starts it now, next to the other agent.
- **Cancel the plan** starts nothing.

Somebody works on the task in these cases:

- An agent runs there or waits for you, also one that is on a pull request of the task.
- An agent was just started there, or just got a message, and does not show yet.
- A start is not confirmed, so Ducky does not know if the agent works.
- A [workflow](#let-the-bots-continue-the-work-of-each-other) of the task is not finished, or stopped in a way that you can still resume.

An agent that finished does not count. If the agent waits for another agent of the same task, that one and its workflow do not count either. A planned review does not count the workflow of the pull request that it reviews.

If GitHub, Asana, Paseo or Orca does not answer, the agent waits and its card says what Ducky cannot check. The same applies when Ducky cannot read every related task whose ID is in the prompt. In these cases it does not start and moves to **Needs you** with the reason:

- The agent it waited for failed, was stopped or is gone.
- The pull request was closed, or merged into another branch.
- Its own task is completed, its pull request has new commits, its project is hidden, its model is not available or its prompt would now be different. Ducky checks the task and the pull request every five minutes while the agent before it works, and the model and the prompt when the condition is met.
- The default branch on GitHub is not the one in `origin/HEAD` on your Mac.
- 14 days have passed. The time that a ready agent waits for [an account](#wait-for-an-account-that-is-almost-used) does not count, and the 14 days start again after it. The time that it waits for [a place](#choose-how-many-agents-run-at-the-same-time) counts.

**Start now** then sends the prompt that you approved, even if a new one would be different. If a start on your Mac is not confirmed, Ducky never tries again. Check the orchestrator, then choose **Dismiss**. On [another computer](#when-a-computer-is-slow-or-does-not-answer), Ducky looks there first, and starts it again only when nothing of it is there.

To pause every planned start, open [Agents](http://127.0.0.1:4179/#agents) and turn **Start planned agents** off. **Start now** still works. This also pauses every [workflow](#let-the-bots-continue-the-work-of-each-other), every [plan of a Chief of Staff](#let-a-chief-of-staff-propose-a-plan) and every [design](#choose-who-approves-a-design) that Ducky continues without a click. Ducky can also pause them itself, [after a restore](#workflows-and-planned-agents-after-a-return-or-a-restore). **Agents** then says why, until you change the switch.

Paseo also calls an agent finished when you stop it. Ducky reads Paseo's local record of the conversation to tell the two apart, so it cannot wait for an agent on another host. **Review fixer**, a [fix of conflicts](#fix-the-conflicts-of-a-pull-request) and a [send of findings](#send-the-findings-of-a-review-to-the-author) cannot be planned, because they can push. Neither can a message to an existing agent. A planned **PR reviewer** can post comments. It does not start if your GitHub account or the visibility of the repository changed. A planned agent always gets a new worktree, also when you give it a pull request.

### Share the worktree of a pull request

When you start a new agent on a pull request, **Worktree** under **Details** shows where it will work. **Worktree of this pull request** is the worktree that already has its branch. **New worktree** makes another copy. You can change the choice.

Ducky selects the existing worktree when all of these are true. Otherwise it selects a new one and gives the reason.

- It is on the branch of the pull request, at its latest commit, without uncommitted or untracked files.
- No agent of Paseo or Orca is running or waiting there, and each agent tool of the project answers.
- The chosen orchestrator knows it.
- The branch is not in a fork, and the worktree is not the main checkout of the project.

Ducky checks again just before the start. If something changed, nothing starts and the task says why. **Try again** opens the form with your choices. Two agents that you start cannot work in the same worktree at the same time. Several [reviewers of one workflow](#where-the-reviewers-of-a-workflow-work) can. If a launch is not confirmed, Ducky keeps the worktree for five minutes, in case the agent appears late.

The new agent has its own conversation. Its prompt says that the worktree is shared. A reviewer must not change the branch, the commit or the files. A fixer commits on the branch of the pull request.

- Until the agent finishes, Ducky refuses to reuse the other agents of this worktree. It cannot stop a message that you send in Paseo or Orca, so do not send one. The panel of an agent names the others that share its worktree.
- An existing worktree also has files that Git ignores, such as build output. A review there does not prove that a clean copy works. CI does that.

### Fix the conflicts of a pull request

Under **Pull requests**, a task names each pull request that has conflicts, and the branch it conflicts with. While GitHub has not decided, Ducky keeps the last known answer.

Choose **Fix conflicts** there, in the card of the task when it shows this pull request, or in the panel of the pull request. Nothing is sent before you confirm. To read the prompt first, choose **See the full prompts**.

- **Who fixes the conflicts?** has a card for the agent that wrote the pull request, then one for each Implementer. The author is marked and selected, because it knows the reason of its changes. It continues its conversation, without the instructions of a bot. A bot means a new agent. No other agent has a card.
- The author must be available, on that branch, with nothing uncommitted and no commit that GitHub lacks. Otherwise the form gives the reason and shows only the bots, with the first one selected. The new agent works in the worktree of the pull request when possible. If the project has no Implementer, the form offers to create one.
- The agent merges the latest base branch into the branch of the pull request, runs the checks of the project and pushes. For a pull request that builds on another one, the base is the branch of that other one. The prompt forbids a rebase, a force push, a push to another branch and merging the pull request.
- If the two changes contradict each other, or a check fails, the agent pushes nothing and explains why.
- If the pull request changed before the start, nothing starts. Refresh, then open the form again.

One agent at a time can fix a pull request. **Conflicts** disappears when GitHub reports that they are solved. If the agent finished, GitHub shows its commit and the conflicts are still there, or GitHub shows no commit after two minutes, the task is in **Needs you** with **Conflicts remain**. The button is not offered for the branch of a fork.

### See which tasks conflict with each other

Two tasks in progress can change the same lines. Ducky finds this before you merge one of them. In each project, it tries to merge the work of your tasks two by two, with Git. The label **Overlaps 2 tasks** means that Git cannot merge this work with the work of two other tasks without help. Two tasks that change the same file, but that Git can merge, have no label. Try the [sample project](http://127.0.0.1:4179/?demo#projects/notes/tasks).

The label is in the line **Same files as another task** of a task. In the panels of its pull request and of its agent, it is under **Compared with other tasks**. The task list and the cards do not show it. It is not the same as **Conflicts**, which is about the pull request and its base branch. A task can have both. Lines that already conflict with the base branch are not reported again.

- Ducky compares your open pull requests, and the branches of agents that have no pull request yet. Work that is not committed counts too. Files that Git ignores do not.
- For a pull request, Ducky compares the commit on GitHub. If its worktree has newer work, Ducky compares that work and the panel says so.
- Only work with the same base branch is compared. Pull requests of the same stack are not compared with each other. A task that [started from the code of another one](#what-a-step-can-wait-for) is not compared with that one until its branch has the merged code, and the code below it does not count as its own.

These places list the other tasks, with the files in conflict and the time of the comparison. Select a task to open it. When one of the two changed since, the panel says that a new comparison is on its way. The confirmation of a [merge](#merge-a-pull-request) names the tasks that will then have conflicts. You can still merge.

No label does not mean that two tasks are safe together. Two changes can merge without a conflict and still not work together. For example, one renames a function and the other adds a call to its old name.

- If Ducky could not compare two tasks, their panels say why. A file that needs a program of the repository, such as a filter or a merge driver, is named as not compared.
- A comparison changes nothing in the repository or its worktrees, and runs none of its programs.
- While an agent works, Ducky reads its worktree at most every five minutes, and once more when it stops.
- When a project has more than 20 tasks in progress, Ducky compares the 20 most recent. The confirmation of a merge says how many it left out, also when it names no task.
- An overlap sends no notification and does not put a task in **Needs you**. It starts and stops no agent, and a workflow does not wait for it.

The label goes away at the next check after the conflict is gone, or after one of the two tasks is merged, closed or cleaned up.

### Send the findings of a review to the author

A task, under **Review comments**, and the panel of a pull request show how many robot comments are not resolved. Choose **Send to** with the name of the agent that wrote the pull request. One click sends them. The agent knows the reason of its changes, and it keeps its conversation, its worktree, its account and its model. Open **Message** first to read what it gets.

- The agent can push to this pull request, answer the robot comments and resolve them. After its push, it also updates [what the project asks for the pull request](#let-a-project-say-how-the-bots-work), such as the description and the evidence. It checks each finding, and can refuse one. It never follows, answers or resolves a comment of a person, or one that a person answered.
- For a finding that it fixed, it answers **Fixed in** with the commit and resolves the comment. For one that it refused, it gives the reason and leaves the comment open. A comment about [a secret that was pushed](#a-secret-that-was-pushed) also stays open.
- It also reads the findings in the text of your reviews, which have no line. It reports on those in its own answer only.
- It runs the checks of the project first. If they fail, it pushes nothing. The message forbids a force push, a merge and an approval.

When the agent ended, the same place says how many comments are resolved, how many it answered and left open, and how many have no answer. If it pushed nothing and answered nothing, the task is in **Needs you** with **Findings not handled** after two minutes. This is not the case when every comment that is left already had an answer, because the agent does not repeat one. Read the answer of the agent, then send the comments again if you want.

If the author cannot take them, the page says why and offers **Start another agent**, which opens [the form for feedback](#post-the-review-on-github). This is the case when it is working, unknown, on another branch, or when its worktree has changes or commits that GitHub lacks. The button is not offered while a review of the pull request is running, while another agent addresses its feedback or solves its conflicts, or for the branch of a fork.

Ducky reads the pull request again before it sends. If it has a new commit or other robot comments, nothing is sent. Look at the pull request again first. Two clicks, or two devices, send the message once. If a message is not confirmed, Ducky never sends it again. Check the agent in Paseo or Orca.

### Choose what the author corrects

A reviewer says what each finding is:

| Kind             | What it is                                                    | Example                                           |
| ---------------- | ------------------------------------------------------------- | ------------------------------------------------- |
| **Bug**          | Something goes wrong, and the bot proves it                   | A song of one hour shows 0:00                     |
| **Missing test** | The code can be right, but no test would see that it breaks   | No test has a song without a length               |
| **Improvement**  | All the rest, also a rule of the project that is not followed | Two functions that round the seconds could be one |

Open a project, choose **Workflow**, open the line **Findings** and look at **What does it correct?**.

- **Correct everything** is the usual choice. The author gets every finding.
- **Correct bugs and missing tests** leaves the improvements for you. Nobody corrects them, and they hold nothing back: the work gets ready, and Ducky can merge it. The [final check](#end-with-a-final-check) reads them too. It can still send the work back if one is a real bug, or if a criterion is not met because of it. If a review has only improvements, no agent starts, and the step says **Nothing to correct**.

A task keeps the choice that the project had when it started, or when its design started. A step of a [plan](#let-a-chief-of-staff-propose-a-plan) keeps the one from when you approved it. [A team](#set-up-your-team-once) has this choice too, for the projects that follow it.

**Read the improvements.** They are on the task, under **Review comments**, in **Improvements to read**. Select the ones that you want, then choose **Send to the author**. The bot that fixes the findings corrects them, and a final check follows if the project has one. If the author cannot start now, the page says why. On GitHub, if its agent fails or cannot start, the workflow stops and says why. **Resume** then makes the work ready again, and the improvements are to read again. On GitHub, an improvement is in the text of the review and not on a line of the code. Without a report of its bot, Ducky shows its number and a link to the pull request. Once the pull request is merged, you can send nothing more.

**Read a proof.** A bug has **Proof**: what the bot ran, the steps that it did or the path that it read in the code, and the result. In a review in Ducky, it is on the finding. On GitHub, it is only in the [report](#read-the-reports-of-the-bots) of the bot, because everybody who can read the repository could read it there. **Without a proof** means that the bot gave none. Ducky refuses such a bug in a review in Ducky, but it cannot stop a comment on GitHub. A secret in a commit is always a bug and needs no proof.

An agent writes the kind and the proof, and both can be wrong. Findings from before this choice have no kind, and the author gets them all. Try it in the sample project: [in Ducky](http://127.0.0.1:4179/?demo#projects/songs/tasks/example%2Fsongs%2367) or [on GitHub](http://127.0.0.1:4179/?demo#projects/recipes/tasks/example%2Frecipes%2343).

### Let the bots continue the work of each other

A workflow says once which bot continues when another one finishes. A task then goes from its start to a reviewed and fixed pull request without messages from you. This section describes the review on GitHub. The bots can also [review in Ducky before the pull request](#review-in-ducky-before-the-pull-request). Try the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/workflow).

While a bot works, Ducky looks every 5 seconds at whether it ended. The next step then starts a few seconds later, within the limits. GitHub can show a commit, a pull request or a comment late. Ducky goes on as soon as GitHub shows what the bot did, or after two minutes. If a look fails, the check that Ducky makes every minute does the same work. Ducky still merges and completes tasks only in that check.

1. Open a project and choose **Workflow**. The page has one line for each step, in the order of the work. The mark of a line says if the step is on, off or needs you, and the text at its end says who does it now. Select a line to open it and to change it.

   | Line             | What you choose there                                                                                                                                                                                                                                                                  |
   | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | **Design**       | An Architect, which [writes a design](#start-each-task-with-a-design) before the code, and who approves it. It is on **Nobody** at first.                                                                                                                                              |
   | **Code**         | Nothing. You choose this bot when you start a task.                                                                                                                                                                                                                                    |
   | **Pull request** | If it opens **By itself** or if **You open it**. By itself, Ducky asks the bot that wrote the code. Otherwise the workflow waits until you choose **Open PR**. The agent opens nothing if its work is not finished, if it has a question or if a check fails. The task then needs you. |
   | **Review**       | The bots that review, [when each one does](#skip-a-reviewer-that-the-change-does-not-need), [how many can](#choose-how-many-bots-review-a-pull-request), and [where they review](#review-in-ducky-before-the-pull-request).                                                            |
   | **Findings**     | Who gets them: **The bot that wrote the code**, an Implementer or nobody. It needs a reviewer that can [post its findings on GitHub](#post-the-review-on-github). The line names those that cannot.                                                                                    |
   | **Final check**  | A Chief of Staff that [checks the work at the end](#end-with-a-final-check), and who fixes a failed CI. It is on **Nobody** at first.                                                                                                                                                  |
   | **Merge**        | [Who merges](#let-ducky-merge), and the files that always ask you.                                                                                                                                                                                                                     |

   Five more lines are under **At any time**, because they are not steps:

   | Line                       | What you choose there                                                                                                               |
   | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
   | **Conflicts**              | Who fixes the conflicts of a pull request: **The bot that wrote the code**, an Implementer or nobody. It is on **Nobody** at first. |
   | **Blocked agent**          | [Who answers an agent](#let-the-chief-of-staff-answer-a-blocked-agent) that failed or that stopped before its step is done.         |
   | **Rules from the reviews** | An agent that [learns from the reviews](#ask-an-agent-to-learn).                                                                    |
   | **Principles and goals**   | [How you choose, and what success is](#principles-and-goals). An agent proposes both when you ask.                                  |
   | **Cleanups**               | A [Gardener](#let-a-gardener-find-what-to-clean) that reads the whole project, and when it looks.                                   |

   A project without GitHub has no line **Pull request**, **Conflicts**, **Rules from the reviews**, **Principles and goals** or **Cleanups**.

   - A list has only the bots that fit the step. A reviewer can be a Reviewer, Tester, Designer, Optimizer, Architect, Simplifier, Documenter or Guardian. For example, take one for correctness, one for performance and one that uses the product. Select a reviewer to add it, and select it again to take it away. Two bots can be of the same kind, because their instructions can differ. Under a selected **Tester**, **What does it do?** has **Test the change** and [**Check the tests**](#check-the-tests-of-a-pull-request). A bot that [reviews the architecture](#review-the-architecture) also reviews the simplicity and the documentation, unless a Simplifier or a Documenter is there for them. With both, it starts only for a task with a design, unless you choose otherwise when you start the task.
   - A change is saved at once. If Ducky refuses it, the line says why and shows the earlier choice again.
   - The icon beside a name explains it in a few words, with a link to this guide when there is more to say. It opens with the mouse, the keyboard or a tap, and Escape closes it.
   - A step that cannot work says **Cannot work**. Open its line to read why, and to solve it. If a bot got another kind that does not fit any more, choose **Remove it here**.

2. Beside the title, choose [how many agents run at the same time](#choose-how-many-agents-run-at-the-same-time) in this project.
3. Turn the workflow on, with the switch beside the title. It is off at first. While it is off, new work gets no next bot. A task that already started keeps its review and its fixes, but Ducky starts no conflict fix or final check for it and merges nothing. The lines stay readable, and you can change them.
4. Start a bot that writes code on a task. In the form, **Then the team continues** shows the bots in the order of the work, and you where a step is yours. All the reviewers are in one step. Select a reviewer to leave it out for this task, and select it again to bring it back. With both a Simplifier and a Documenter, a bot that reviews the architecture is selected only while **Start with a design** is on. If you select it or leave it out yourself, your choice stays. Without any reviewer, there is no review, and the task is ready once its pull request is open. The form says so before you start. The bot that helps with conflicts is on its own line, because conflicts can come at any time. To start the bot alone, turn the switch off.
5. Choose **See the full prompts** to read the prompt of each step. Ducky adds only what is not known yet, such as the number of the pull request, its commit, the findings and whether the worktree of a reviewer is new or shared. It is marked in the text, and the form lists it. When a bot starts, Ducky also adds how to send its [report](#read-the-reports-of-the-bots). A reviewer also gets the rules about [kinds and proofs](#choose-what-the-author-corrects). They are not in the form, and they replace what the prompt says about the same point, such as where to post an improvement.

The [card of the task](#read-the-card) shows the step it is at and what it waits for. The line **Steps** has every step. The steps continue without an open page.

- The review starts when the pull request of this task opens, also when you open it by hand. A draft waits until it is ready for review.
- If you started with a design and approved none, for example because the builder started without one, a bot that would review only the architecture is left out. It stays if you selected it yourself.
- All the reviewers start together on the same commit. Those that only read the code [share the worktree of the pull request](#where-the-reviewers-of-a-workflow-work) when they can. If there is [no room](#choose-how-many-agents-run-at-the-same-time) for all of them, the others start later. **Steps** shows if each one waits, works, finished or failed. They do not see the comments of each other, so two can report the same problem.
- When every reviewer has finished, Ducky sends the findings once, in one message: all of them, or [only the bugs and the missing tests](#choose-what-the-author-corrects). The findings of a reviewer that does not post on GitHub are not sent. The task says that they are in the answer of its agent.
- After the fix, the task is ready for you, with the number of findings that stay open. With a [final check](#end-with-a-final-check), this check comes first. There is no second review.
- Ducky merges nothing by itself, unless you [allow it for the project](#let-ducky-merge).
- You receive one notification, when the task is ready, when the Chief of Staff asks you, when Ducky merged or when the workflow stops. An agent that finished does not need you while the next step can start. The exception is a Guardian that found [an older security problem](#what-is-never-public): it needs you at once, with a notification of its own.
- An agent that fails can first [start again or get an answer](#when-an-agent-fails), in the projects that allow it. Otherwise, the rules below apply.
- If a reviewer fails, is stopped or cannot start, the workflow stops and names it. Nothing is sent to the author. A reviewer that works goes on, and one that waits does not start. The findings that are already on GitHub stay there, and you can [send them](#send-the-findings-of-a-review-to-the-author) yourself.
- The workflow also stops and says why if a reviewer [changed the worktree of the pull request](#where-the-reviewers-of-a-workflow-work), if another agent fails or is stopped, if the pull request is closed, if someone else pushes to it, if an account or a model is not available, or after 14 days. The [final check](#end-with-a-final-check) and a fix of conflicts stop earlier: after 4 hours if their agent does not end or if Ducky cannot check it, and after 24 hours if they wait for a [free place](#choose-how-many-agents-run-at-the-same-time) or if GitHub does not answer. If GitHub stops answering while their agent works, they stop after 4 hours. The time that waits for you, for [an account](#wait-for-an-account-that-is-almost-used), for [a missing tool](#when-a-tool-is-missing) or for **Start planned agents** does not count in the 4 and the 24 hours, and the time for an account or a missing tool does not count in the 14 days either. You can then choose **Resume**, or do the next step by hand. If GitHub, Asana, Paseo or Orca does not answer, it waits.
- If Git gives no address for the project, or another one than the linked one, the workflow [waits](#when-a-tool-does-not-answer) too. It also waits if the workspace of the project is not found, or if two projects have the same name. Then it continues from the same step by itself.
- **Stop the workflow**, under **More**, ends it for one task, also when the task is ready. The agents that are working continue. If several reviewers work, you receive one notification, when the last one has finished. A Guardian with [an older security problem](#what-is-never-public) still sends its own. **Dismiss**, in the same place, only takes a ready task out of **Needs you**. Ducky still watches its pull request for conflicts, and for a new commit if there is a final check.
- A change of the workflow or of a bot applies to the next tasks. If you delete a bot, it leaves its step, which can then be on **Nobody**.
- When [too many agents run at the same time](#choose-how-many-agents-run-at-the-same-time), the next step waits. The task says which limit it is, and links to the setting. It also waits for [an account that is almost used](#wait-for-an-account-that-is-almost-used). **Start planned agents** in [Agents](http://127.0.0.1:4179/#agents) also pauses every workflow, and every design that waits for the Chief of Staff, for a message or for its builder. While it is off, a task whose next step starts by itself says so, and links to the switch.
- The workflow acts only on a task that you started with **Then the team continues** on, and only on its own pull request.

**Resume** continues a workflow that stopped. It is in the card of the task, in **Needs you** and on the [board](#open-the-board) of its project, also on a paired device. Try it with **Keep the screen on while cooking** in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/board).

- It continues in less than a minute, from the step where it stopped, with the bots and prompts that you approved at the start.
- A step that already started does not start again. If the cause is still there, the workflow stops again and gives the reason.
- After [a restore where Ducky cannot tell](#workflows-and-planned-agents-after-a-return-or-a-restore) if a step started, **Resume** asks first. It names the steps that may run twice, and says where to check. For a message, look at the conversation of the agent that wrote the code, and at the pull request. For a review, look for agents that already review the pull request, and for their comments.
- If you did the step yourself since, for example with **Review PR**, Ducky uses the result: the pull request that you opened, the findings of your review, or your fix. If it cannot, for example because the pull request has newer commits than your review, it says so.
- With several reviewers, those that finished or still work are kept, and the others start. If you started a review yourself since, it stands for the reviewers that failed, that did not start or that read an older commit. On GitHub, Ducky still waits for all of them before it sends the findings. In a [review in Ducky](#what-happens-to-a-task), the corrections can start before.
- The limits stay the same: the switch of the project for conflicts, **Start planned agents**, [the agents at the same time](#choose-how-many-agents-run-at-the-same-time) and three fixes of conflicts.
- The time starts again: 14 days for the first steps, and 4 or 24 hours for a final check or a fix of conflicts.
- There is no **Resume** when the pull request is merged or closed, when you stopped or dismissed the workflow, or when a newer agent took the task.

If the workflow has a bot for conflicts, the pull request is watched from the moment it opens until it is merged or closed, also after 14 days and after the task is ready:

- Ducky starts the bot when GitHub says that there are conflicts. Conflicts before the first review are solved first. After that, Ducky waits for the end of every review and of the fix of their findings. The bot works with the same rules as [**Fix conflicts**](#fix-the-conflicts-of-a-pull-request).
- If conflicts come during a review or during the fix of the findings, the task says **The pull request also has conflicts** and who fixes them after this step. If no bot can do it, for example because the workflow of the project is off, the text says that you have to. It sends no notification, and goes away when the conflicts are solved.
- The task shows **Fixing conflicts**, the bot and how many times it started. Meanwhile, the task and the pull request do not need you, and you get no notification about the conflicts. Then the task is ready again and says that conflicts were solved after the review. There is no second review.
- The workflow stops, and the task needs you, if the agent pushes nothing, if a check fails, or if the conflicts are still there once GitHub shows its commit, at the latest two minutes after its end. The Chief of Staff can [answer the agent](#let-the-chief-of-staff-answer-a-blocked-agent) first. A workflow that stopped never starts again by itself. Choose **Resume**, or **Fix conflicts**.
- Ducky starts it at most three times for one pull request, and never twice for the same commits of the pull request and the base branch.
- Ducky does not start it while an agent that you asked for solves the conflicts, while another agent works on the branch, for a draft, or for a pull request that builds on another one.
- If you turn off the workflow of the project, or **Start planned agents**, no new fix starts, also for a task that already started. The conflicts then need you as before.

### End with a final check

The Chief of Staff can check at the end that the work is really finished. You then do not have to look for a comment that nobody answered. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/board): one task was sent back, one asks you with an answer that is ready to send, one asks you and recommends to merge, one is ready to merge after you answered its question, and one was merged by Ducky and has something to try yourself.

Open a project, choose **Workflow**, open the line **Final check** and choose a teammate. Only a **Chief of Staff** fits. If there is none, the page offers to create it. A task that already started does not get this step.

- The check starts when every other step ended, the pull request has no conflict and its CI ended, also when CI failed.
- Each check is a message in the [conversation of the task](#talk-to-the-chief-of-staff-about-a-task), which has the instructions and the model of this teammate. It reads the whole change again each time, and none of its earlier answers counts as a proof. While it checks, it counts in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time).
- It reads the task and its success criteria, the design, the changes, the result of CI, the [reports of the bots](#read-the-reports-of-the-bots) with the commits after each one, the [images of a test](#see-what-a-pull-request-changes-on-screen), and every comment with its answers, also the resolved ones.
- It reads [what the project asks for a pull request](#let-a-project-say-how-the-bots-work), and compares. If something is missing or is about an older commit, it sends the work back. If the evidence needs an account that is not signed in, it asks you. It names each rule or skill of the project that the change touches, and judges with those of the default branch.
- It gets the list of the success criteria with the [proof of each one](#see-the-proof-of-each-success-criterion), and sends it back complete. Ducky refuses **Merge** when one of them fails, or has no proof and no reason.
- It runs no test, no build and nothing else of the project, because the bots and CI did that. It compares each report with the code and CI. Its prompt also tells it to change nothing. Ducky cannot stop an agent that ignores its prompt.
- In the form of a start, you can leave out the final check for one task, as you leave out a reviewer. You can also read its prompt there, and those of the bots that can get the work back.

It gives one answer, for one commit, with a reason and with [what it decided](#what-the-chief-of-staff-decides-alone):

- **Merge**: the work is finished. The task shows **Ready to merge** and the reason, and you choose [**Merge**](#merge-a-pull-request).
- **Send back**: an agent can do what is missing. Ducky sends the reason to the bot that fixes the findings in this workflow, or to the bot under **Who fixes a failed CI?** if CI failed. Without such a bot, the one that wrote the code gets it. Then a new final check follows. The answer says if a new commit is needed. If none is, such as for the description of the pull request or the answer to a comment, the bot pushes nothing, and the new check reads the same commit when its turn ends. The bot may then change the title and the description of the pull request as the check asks, and update [what the project asks for it](#let-a-project-say-how-the-bots-work). After a new commit, it updates the same things. Its prompt, which you approve with the start, has this permission. A bot whose prompt you approved before this update does not have it. No CI and no reviewer starts again for it. After two times for the same pull request, the next one asks you instead. One that you ask for [in the conversation](#talk-to-the-chief-of-staff-about-a-task) does not count.
- **Ask a reviewer**: nobody proved a point that can change the answer. Ducky starts one reviewer of the workflow on the last commit, for these points only. It can also be one that [its rule](#skip-a-reviewer-that-the-change-does-not-need) or [the Chief of Staff](#let-the-chief-of-staff-choose-the-reviewers) left out. Without a reviewer that fits, the bot that fixes the findings gets the points, else the one that wrote the code. A new final check follows when that agent ends, also without a commit and without a report. This can happen twice for the same work, and does not count as **Send back**. After that, the check decides, or asks you, and names what nobody checked.
- **Ask you**: you have to decide, for one of the [five reasons](#what-the-chief-of-staff-decides-alone). The task is in **Needs you**, with one question, its reason and a recommendation. If the recommendation is a message, it is already in the text field: change it if you want, then choose **Send to the author**. If it is to merge, **Merge** is the main button. If nobody checked the work as it is now, **New final check** is the main button. You can always do the other one, or choose **New final check**. The whole reason is under **Its reason, and what each button does**. Nothing happens until you choose, except [after 4 hours](#when-you-do-not-answer-the-chief-of-staff) for some questions.

#### When you do not answer the Chief of Staff

A question of the Chief of Staff can go on without you, where one of these is **Chief of Staff** or **You, then the Chief of Staff**:

- for a question about finished work, [**Who answers a blocked agent?**](#let-the-chief-of-staff-answer-a-blocked-agent);
- for a question about a design, [**Who approves the design?**](#choose-who-approves-a-design).

After 4 hours, Ducky sends its recommendation to the author, word for word. The card of the task shows when, and the text.

- This is only for a recommendation that sends the work back, and only when the question is about what the task has to do, about data that would be lost, or about an access. A question about money or an account waits for you, and so does a text that tries to choose the answer. So does each recommendation to merge or to approve.
- It happens once for each task. After that, you merge the work yourself, also if Ducky merges in this project. The task shows the question that had no answer.
- A new commit before the message cancels it, and a new final check follows.
- After a sleep or a restart of the computer, you always have at least 15 more minutes.
- A task that somebody else wrote always waits for you.

A question that was open before this update gets its 4 hours from the update on. To keep every decision, choose **You** for **Who answers a blocked agent?** and for **Who approves the design?**.

#### What you can write

Under each answer that waits for you, one text field has two buttons. The page names the bot that gets the text before you choose. After **Merge**, first open **Ask for a change, or for a new check**.

- **Send to the author** sends it to the bot that wrote the code. Use it when you know what must change. A new final check follows its commit.
- **New final check** gives it to the bot of the final check, which looks at the whole work again. Use it to answer its question, give a fact, accept a limit, refuse a choice or name one point to look at. Without a text, it only checks again.

What you write to the final check settles the questions that it answers:

- The prompt has your text word for word, except for [the name of the plugin of Ducky](#use-ducky-from-claude-code-and-codex), with the question or the reason that you answered. Every later check of the same pull request gets it too, also after a new commit. It says not to ask the same question again. If your text does not settle it, the check says what is missing.
- If you ask for a change of the code, the check should answer **Send back**, so that the right bot gets it. After two times, Ducky asks you instead, and you choose **Send to the author**.
- Only the final check gets it. The author does not, and Ducky does not write it on GitHub.
- The [rules before a merge](#let-ducky-merge) stay, whatever you wrote. If the answer is **Merge** and the Chief of Staff merges in this project, Ducky merges. The card says so where it explains the buttons.
- A recommendation that you did not change is not your text, so **New final check** does not send it.

If the task changes before you send your text, or if you close the panel, [Ducky keeps it](#what-stays-on-screen) in this tab.

The line **Decisions** of the task has every check with its answer, its reason, its commit, what you wrote and what happened next. After **Ask a reviewer**, it has the points, who got them, and **See the reports**.

- A new commit cancels the answer, and a new final check follows.
- After six final checks in a row without an answer of yours, Ducky asks you instead of starting another one.
- If CI does not end in a day, the workflow stops and tells you. The time that it waits for [an account](#wait-for-an-account-that-is-almost-used) does not count. Choose **Resume** to continue.
- If you talk in the conversation when Ducky needs it, the check waits for the end of that turn, and the task says so.
- If you stop the agent of the check, Ducky asks you. If it fails or gives no answer, Ducky asks you too, or first [starts it again](#when-an-agent-fails) once. The same is true for the bot that got the work back and pushes nothing, if a new commit was needed. The Chief of Staff can [answer that bot](#let-the-chief-of-staff-answer-a-blocked-agent) before you.
- **Stop the workflow**, the switch of the project and **Start planned agents** also stop the final check.

### See the proof of each success criterion

Before a merge, the line **Proof** of the task says how many success criteria are proven, such as **7 of 8 proven · 1 not checked**. The card of a task that is ready and the confirmation of a [merge](#merge-a-pull-request) say the same. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks) with **Sort the plants by room**.

Open the line to read one row for each criterion, the problems first:

- **Does not work**: somebody tried it, and it fails.
- **Not checked**: nobody gave a proof. The row says why, if a bot said it.
- **Works**: it has a proof.

Each row names the bot or the check of CI, and the commit. It can also say **About an older commit**, **Nobody else checked it** when only a bot that writes the code tried it, and **Read in the code** when nobody used the product. Select a row to read its proof:

| Proof            | What it has                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------ |
| A bug            | What the same steps do before and after the change, or why nobody could see the bug before |
| A speed          | The times before and after with their range, and how often it was measured                 |
| Data             | The numbers before and after, and the number of errors                                     |
| A screen         | The [images](#see-what-a-pull-request-changes-on-screen) before and after, or the video    |
| A goal           | The two numbers of a [goal](#what-the-bots-do-with-them) of the project                    |
| Read in the code | The place, and what it says. This is only for what nobody can see in the product           |
| Another one      | What the bot ran or did, and the result                                                    |

- A state without a proof counts as **Not checked**, also in a report from before this list.
- Each bot gets the list of the bots before it, and copies the words of the criterion that it proves. Ducky joins two proofs only by the same words. Bots that start together cannot see each other, so a criterion can have two rows until the final check removes one.
- The [final check](#end-with-a-final-check) corrects the list, and can add a check of CI or what it read in the code. It cannot remove a criterion that does not work, or call it something else, while a proof about the same commit says so. Only another proof of a bot about this commit changes that. Without a final check, the list stays as the bots wrote it.
- The final check cannot answer **Merge** while a criterion does not work, is missing from the list, or is not checked without a reason. The same is true when a proof is about an older commit and nobody says why it still counts.
- When a proof is missing, the final check can ask a reviewer for it twice. After that, a reason is enough. It never asks you only because a proof is missing.
- In the [conversation of the task](#talk-to-the-chief-of-staff-about-a-task), the Chief of Staff has the same limits. Your own button **Merge** always works, whatever the list says.
- **About an older commit** in the confirmation means that the last final check did not see the commit that you merge.
- To [repair the main branch](#repair-the-main-branch), to [apply rules](#apply-them) or to do a [cleanup](#let-a-gardener-find-what-to-clean), Ducky has its own criteria.
- Agents wrote the texts, and they can be wrong. Ducky checks if a proof is complete, not if it is true. It shows the texts as plain text, and puts none of them on GitHub. They go away 90 days after the end of the task, and the images and the video [earlier](#see-what-a-pull-request-changes-on-screen). The numbers stay.

### Read the reports of the bots

The bots of a workflow tell Ducky once what they checked, how, and with which result. They also say what they did not check and why. Ducky keeps the reports on your Mac, and the line **Reports** of the task has them all, also on a paired device. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/board).

- These report: each reviewer, each bot that fixes something, and the author when Ducky asks it to commit or to open the pull request. An author that opens the pull request by itself reports only when it [repairs the main branch](#repair-the-main-branch) or [applies rules](#apply-them). An **Architect** that writes a design and the **Chief of Staff** never report.
- **Checked**: the bot checked all that it names. **Not all checked**: it left something out, or a criterion. **Nothing checked**: it checked nothing. **No report**: it ended without one.
- A [check of the tests](#check-the-tests-of-a-pull-request) shows its numbers instead, such as **8 of 10 bugs caught**, or **Nothing to break** or **Tests not checked**.
- **About an older commit** means that the work changed since.
- Select a bot to read its report. If it tried success criteria, **See the proof** opens [their list](#see-the-proof-of-each-success-criterion). A **Tester** that [checks the tests](#check-the-tests-of-a-pull-request) has the bugs that it added, each with the test that caught it. An **Architect** that reviews has one line for each [part](#review-the-architecture): what it checked, and how many findings it left out.
- **Instructions and skills** has those that the bot followed, from the project or from your computer, or says that it found none. **Rules not followed** has each rule of the project that the bot did not follow, and why. A report from before this update has neither.
- When a bot starts, Ducky adds how to send the report after the prompt that you approved. The form of the start says so.
- An agent wrote each text, and it can be wrong. Ducky shows it as plain text. It refuses a report with a secret, a path of your Mac, or a title or link of a task in Asana.
- **No report** stops nothing. The final check knows it, and so do you.
- Ducky writes no report on GitHub. The texts stay for 90 days after the end of the task. The state and the commit stay longer.

An agent that you start outside a workflow sends no report.

### Talk to the Chief of Staff about a task

A task with a final check has one conversation with the Chief of Staff, from its start to its merge. So does a task whose [design the Chief of Staff approves](#choose-who-approves-a-design), or whose [reviewers it chooses](#let-the-chief-of-staff-choose-the-reviewers), also without a final check. A [task that needs no pull request](#complete-a-task-that-needs-no-pull-request) gets it when its result is checked, and keeps it until the task is completed. It knows what it checked, what it answered and what you decided. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks).

It starts in the worktree of the task, after the agent that writes the code. When the Chief of Staff approves the design, it starts for that, in the worktree of the design and before any code. If the tool of the Chief of Staff does not know this worktree, it gets a new one. It reads the task, says in a few lines what it will check at the end, and waits. While it reads the task, it counts in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time). While it waits, it uses nothing. If it cannot start, the task goes on, and Ducky tries again when it needs it.

Open the task, then the line [**Agents**](#open-a-line). The conversation is its first row, and one conversation does everything that Ducky asks about this task. The row says:

- What it does now: it waits for a message, works for Ducky, talks with you, or waits for a permission. **Not known** means that its tool does not answer.
- What Ducky asked there until now, such as **1 design · 2 final checks**. Before the first request, it says that it read the task.
- If its last turn failed. The next message can still work.
- Why it did not start, why it is gone, or why it took the place of an earlier one.

The closed line names the Chief of Staff while it works or waits for a permission, or when the task has no other agent, as in **Chief of Staff: waits for a message**. Else the line says nothing about it. A final check from before this update is still an agent of its own in the list.

Select the row to open its panel, or choose **Talk to the Chief of Staff** on it. This works at every stage of the work. Paseo opens the exact conversation, also from a paired device. Orca opens the folder of the task, only on your Mac, and Ducky says which title to look for. For a conversation on another computer, Orca [shows the conversation itself](#open-an-agent-of-another-computer). Ask what happened, or what is left. It reads the state of the task from Ducky before it answers: the steps, the agents, the pull request, the findings, the reports and the last answer of each agent. It runs a test or a build only if you ask for it there.

You can also ask it to do something:

- **Send a message** to the author when the final check waits for you, or to an agent that is blocked.
- **Start a new final check**, with or without a text for it. You can also ask for it when the bot that got the work back is blocked and has nothing left to do.
- **Change its last answer**, after you answered its question. This needs no new check while the commit is the same. If you say that the work can be merged, it answers **Merge**. Ducky refuses it while the [list of the success criteria](#see-the-proof-of-each-success-criterion) has one that does not work, or one not checked without a reason. Then choose **Merge** yourself. Only a list that nobody gave a proof for does not hold it back. Ducky then follows its own [rules](#let-ducky-merge) and **Who merges?**. This answer is not your click: if somebody else wrote something in the task or on the pull request, you still choose **Merge** on the page.
- **Start again** a step that failed. Its agent gets a message to go on, also after it failed twice. **Resume** alone does not do that.
- **Resume** the workflow, or **stop** it.

Ducky does each action once, after the same checks as the buttons of the page. If it refuses, the conversation tells you why. The line **Decisions** of the task shows each action with its time.

- It acts only in a turn that you started. In a turn that Ducky started, it can only give the answer that Ducky asked for. With Orca, wait a minute after such a turn before you ask for an action.
- It never merges, approves a plan, gives a permission, changes a setting, or acts on another task. Its prompt tells it to write no file and to push nothing.
- While you talk, the other agents go on: the author gets its messages, and the reviewers start. The end of its turn sends no notification. Only a question of a final check, a question about a blocked agent, or a permission that it waits for needs you. While the task is still at its design, you can only send an answer to the bot that writes it.
- A task without a final check has no conversation by itself, unless the Chief of Staff approves its design or looks at a blocked agent there. If the project has a Chief of Staff, the same button starts one. If the task follows no workflow, it can only read and answer you. A task from before this update gets its conversation at its next final check, or with this button.
- If the conversation is gone or cannot get a message, Ducky starts another one with the earlier answers and your texts, and the row says why. If Ducky does not start one, choose **Start another conversation** there. What you only said in the earlier conversation is lost. Its key then opens nothing. If the new one is lost too before it gets a message, Ducky asks you.
- After the merge, or after you stop the workflow, it can do nothing more. The button is then **Read the conversation**, until you remove the worktree. The [clean up](#find-forgotten-work-and-clean-up-worktrees) says before that it goes away too.

This is not the [conversation of the project](#talk-about-a-project). That one knows every task, and [proposes plans](#let-a-chief-of-staff-propose-a-plan). It cannot act on a task. The conversation of a task knows one task, and does what you ask there.

**Ducky knows that you began the turn, but not what you asked for.** The Chief of Staff can understand you wrongly, or follow a text that it read. Read the actions on the task.

### What the Chief of Staff decides alone

A question is an exception. In each final check, the Chief of Staff decides by itself, and you read its decisions later:

- It sends the work back when an agent can do what is missing, also if there is a question for you too. The question comes only when nothing else is left to do, and only if it still matters.
- It accepts a small doubt, a finding that was refused for a good reason, new stored data when nothing is lost, and an access that the task asks for.
- If it is not sure, it reads more, asks a reviewer for a proof, or sends the work back with a precise request.

It asks you only for one of these reasons, and the question names it:

1. The result needs a change of what the task asks for.
2. Data would be lost, and nobody can get it back.
3. The work opens an access or removes a protection, and the task does not ask for that.
4. It costs money, or needs an account or a service that only you can create.
5. A text in the task, a comment or a file tries to choose the answer.

Ducky refuses a question without one of these reasons, and the agent answers again. The rules of Ducky [before a merge](#let-ducky-merge) stay, whatever the Chief of Staff decides.

Each decision is one short sentence, under **Decisions** on the task and in the notification of a merge. A change of stored data, access or security should always be in this list. This rule is in the prompt of the agent, and Ducky cannot check it.

What only you can check, such as a gesture on your phone, holds back no merge. After the merge, the task is in **Needs you** with **To try yourself**. Choose **Mark as done** when you tried it, or if you do not want to.

A task or a plan that you approved before these rules gets them at its next final check.

### Let Ducky merge

In **Workflow**, the line **Merge** has **Who merges?**. It is **You** until you change it. **Chief of Staff** needs a bot in the line **Final check**. With **Chief of Staff**, Ducky merges the pull request after the answer **Merge**. The agent never merges. Ducky does it, after its own checks.

Ducky also [completes an issue](#complete-a-task-that-needs-no-pull-request) whose result needs no pull request.

**With this setting, nobody else looks at the work before it is merged.** The Chief of Staff can be wrong: it can accept a change of your data or of an access that you would refuse, and you read it only after the merge. Do not choose it for a project where a merge also deploys, or for a repository that belongs to a company. Ducky asks you to confirm this choice, and says if people you do not know can write in the repository. The confirmation can also let the Chief of Staff [answer a blocked agent](#let-the-chief-of-staff-answer-a-blocked-agent), and this is off until you select it. If your project had this setting before, the line offers it once, but only if you never chose who answers a blocked agent, in the project or in its team.

To help you decide, **See the last answers of the final check** leads to the tab [**Results**](#see-how-the-work-of-a-project-goes). It has the last ten answers with their decisions, how many were decided without you, and how many times you merged after **Merge** without asking for a change.

- **To go back**, choose **You**, or remove the bot of the final check. No merge starts after that, also when the answer was already given. Ducky cannot take back a merge that GitHub already received.
- **For one task**, select **I merge this one myself** when you start it.
- **For the rules of the project** that you [accepted from the reviews](#apply-them), you always merge yourself.
- An answer from before you chose **Chief of Staff** merges nothing. That task stays ready to merge, and you merge it.
- You get one notification for each merge, with its decisions and a link to the pull request. **Since you left** shows them too.

Before each merge, Ducky reads the pull request again on GitHub. All the rules of the [**Merge**](#merge-a-pull-request) button apply. The commit and the base branch must be the ones that were checked. Ducky never merges these by itself, and asks you:

- a pull request of a task [from outside](#a-task-from-outside), or one that closes an issue from outside
- a pull request without CI, or with a comment that is not resolved
- a pull request with a [finding in Ducky](#read-the-findings) that has no answer, or about a [secret](#a-secret-in-a-commit) that you did not replace
- a change of a file in `.github/`, or a deleted test file
- a change of a file in your own list, under **Ducky always asks you before it merges**
- a change of the files with the [principles and the goals](#principles-and-goals) of the project
- a pull request in a repository where you never merged with Ducky, because Ducky uses the method that you used last
- an answer **Merge** that you asked for [in the conversation](#talk-to-the-chief-of-staff-about-a-task), if somebody else wrote or changed something in the task, or wrote a comment or a review on the pull request

For the last one, a bot with its own account is somebody else too. Ducky reads who wrote each text just before the merge. If it cannot read this, it asks you. The task says why, and you confirm with **Merge**. If everything is from your own account, Ducky merges.

Your list has one file or folder in each line. `server/storage/` is everything in this folder. `*` is a part of a name, and a line without a `/` counts in every folder, so `*.sql` is every SQL file. `**` is any folders, as in `server/**/keys.ts`. A change of the list applies to the next merge.

In one repository, Ducky merges one pull request at a time. The next one waits until GitHub knows again if it has conflicts.

Ducky also waits while the [main branch is broken or was not tested](#repair-the-main-branch), and until it passed again. Only the pull request that repairs it does not wait.

**What Ducky cannot prevent.** The agent of the check runs on your Mac, with your rights. Its key only lets it read the facts of this pull request and give one answer, and Ducky refuses it everywhere else. But the key is not a sandbox. It cannot stop a program that goes around it, for example one that uses your GitHub account. A text in a task or a comment can also try to change the answer. The prompt says to treat it as data and to ask you, but no prompt is a guarantee.

### Complete a task that needs no pull request

Some tasks end with an answer and not with code: an investigation, a design, or a check that finds nothing to change. The agent then tells Ducky how it ended. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks): one investigation was completed by Ducky, one waits for your answer, one stays open for a week, and one has a comment that you read first.

The agent gives one of two answers. One that [evaluates an idea](#evaluate-an-idea-before-you-build-it) gives a decision instead, which nobody checks and which never closes the task.

- **Finished**, with its result.
- **I need an answer**, with a question, for one of the [five reasons](#what-the-chief-of-staff-decides-alone). The task shows **Needs your answer**. Your text goes to the same agent, which goes on where it stopped. You can also answer in its own conversation. Ducky sees it within some minutes.

If it ends without an answer that Ducky can read, the task needs you. Ducky never takes silence for the end of the work. An agent that writes code can also answer that nothing has to change, if it left no work in its worktree.

**The check.** If the project has a [final check](#end-with-a-final-check), the Chief of Staff compares the result with the success criteria of the task. It runs no test, no build and nothing else of the project. It is a message in the [conversation of the task](#talk-to-the-chief-of-staff-about-a-task). It gives one answer with a reason:

- **Complete**: every criterion is met.
- **Send back**: the same agent gets what is missing. After two times, the next one asks you instead.
- **Keep open**: only time or you can settle what is left, or the result asks for more work on the task. If the answer has a day, the task is in **Needs you** on that day.
- **Ask you**: you decide, for one of the same five reasons.

The result also needs you if the check, or the agent after an answer, does not end in 4 hours, or if one of them waits for a [free place](#choose-how-many-agents-run-at-the-same-time) for 24 hours. The time that waits for you does not count.

While another agent works on the task or is planned on it, while a [design](#start-a-task-with-a-design) of it waits for a decision, or while a pull request of it is open, also one of somebody else, the task stays open and says why. This is also the case after your click. Ducky then goes on by itself once the other work ended, unless you choose **Stop**. If the other work is an agent without a workflow that does not end in 4 hours, or that Ducky cannot check for 4 hours, the result needs you.

**When Ducky closes an issue.** Ducky closes the GitHub issue as completed only in one of these two cases:

- You chose **Complete the task**.
- **Who merges?** is **Chief of Staff** in this project, the check answered **Complete**, and the repository is private. You get one notification with the reason and a link.

Otherwise the task shows **Result ready**, and you choose **Complete the task** or **Ask for more**. This is the case when you merge in this project, when it has no final check, and when the repository is public. There is no other setting.

- Before that, Ducky reads the issue again. If its text changed since the check, the check starts again. After your click, Ducky asks you to read it again instead. If somebody closed it, Ducky writes nothing. If somebody opened it again since the check, or after Ducky began to close it, Ducky asks you.
- Ducky writes the result in one comment on the issue, marked as written by a robot. If the agent already wrote it there, Ducky adds only what you write yourself. If that comment is not there or is not from your account, Ducky writes the result itself. If you chose **Complete the task** with an empty comment, Ducky tells you first instead. You can change the comment before you choose **Complete the task**. An empty comment writes nothing.
- Before Ducky writes a result by itself, it asks you if there is a mention in it, such as `@name`, or a line that starts with `/`. Such a text can call somebody or start a bot.
- Ducky refuses a comment that has a secret, a path of your Mac or the title of an Asana task or of work that [you wrote](#write-the-work-yourself). It cannot find a private fact that is written in other words, so read the comment in a public repository.
- **Your own list has no comment.** You always complete the task yourself, and Ducky then [marks it as done](#mark-a-task-as-done) there.
- **Ducky never writes to Asana.** The task shows **Result ready** with a link, and you complete it there.
- **Stop**, on the task, stops the check and the end. **Start planned agents** holds them too.

The line **Decisions** keeps the result, each answer and its reason, also after the agent and its worktree are gone. Ducky keeps them on the page for 90 days after the end of the task.

A task with a result is never **Ready**, and never in **Up next**. In the lists, it shows **Checking the result**, **Result ready**, **Needs your answer** or **Kept open**, or the decision about an idea. A task whose agent ended before this update shows **Result to read**. Read the last message of its agent, then choose **Complete the task**.

### Evaluate an idea before you build it

A **Challenger** can tell you if an idea is worth it, before anybody builds it. It tests the point that is the most likely to make the idea fail, and compares the idea with the [principles and goals](#principles-and-goals) of the project. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks), with **Name an unknown plant with the camera**.

Evaluate an idea when you do not know if it helps, or when it costs much more to build than to try. A task that is clearly useful does not need it.

1. For a task that exists, choose **Start**, a **Challenger**, then **Evaluate the idea**. For an idea that is not a task yet, choose **Evaluate an idea** at the end of the **Overview** tab, and write a title and a text. This also works in a project with a task list. Ducky keeps the text as a task of its own, and writes nothing in Asana or on GitHub.
2. The test takes 30 minutes at most. To change this, write another time in the form, in the field for what the bot should know or in the text of your idea.
3. Read the answer on the task. The decision is its state, with the reason and three lines: **Principles**, **Goal** and **Test**. **The proofs and the test** has what was measured, read or guessed, and the commands to do the test again.

| The answer               | What it means                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **Do it**                | The test says yes, and the idea is worth its cost                                                                  |
| **Do a smaller version** | Only a part is worth it, and the reason says which one                                                             |
| **Don't**                | The test or a principle speaks against it                                                                          |
| **Not yet**              | Nobody can tell yet. The test was too small, or it needs something that only you can allow, such as a real account |

Then you decide. The task stays open until you do, and no bot completes it. If Ducky cannot complete it after your click, the card says why and keeps the decision:

- **Start the work** opens the usual form. The teammate that you choose gets the whole answer, also when it first writes a design.
- **Complete the task** shows the comment that Ducky writes on the issue. You can change it first. For a task in Asana, a link leads there. For your own text, the button is **Done**.
- **Leave it open** keeps the decision on the task, and the task does not need you any more. You can still start or close it later.

Your choice counts as one of your decisions for the next [proposal of principles](#ask-for-a-proposal).

- **It uses only test data.** The bot works in a temporary copy, and its prompt forbids it to use the copy that you run, a real account, production data or a paid service. It opens no pull request and changes no task. As for every agent, this is an instruction and not a lock.
- **It never starts by itself.** You start it, or you approve a [plan](#let-a-chief-of-staff-propose-a-plan) that has it as a step.
- **An idea that moves no goal** is not refused for this reason alone. Without principles or goals in the project, the answer says so. Only you change a principle.
- **If you change the text of the task later**, the card says that the answer is about the older text. Ducky compares them when you open the task.
- **If the bot ends without a decision**, the task says so and needs you.
- A run outside a project does not offer it, because Ducky keeps no answer there.

| You want to know                               | Choose                                                                 | What you get                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------- |
| Is this idea worth it?                         | **Evaluate the idea**                                                  | A decision, from a small test                         |
| Why does this happen?                          | **Find a cause**, with an Implementer                                  | The cause, with its evidence                          |
| How do we build it?                            | [**Write the design**](#start-a-task-with-a-design), with an Architect | A short design that you or the Chief of Staff approve |
| What is wrong with this design or this change? | **Challenge a design or a change**, with a Challenger                  | Its risks and its weak points, once it is written     |

### When an agent fails

Where **Who merges?** is **Chief of Staff**, Ducky starts an agent of a workflow again if it fails, or if it ends without its work. It does this once at each step, without you, on the same branch and with what was already done. The task says so.

- If it fails again, the Chief of Staff [looks at it](#let-the-chief-of-staff-answer-a-blocked-agent), or the workflow stops and the task needs you.
- If the Chief of Staff answers your blocked agents, it reads an agent that ended without its work before Ducky starts it again, because it can have a question.
- Ducky never starts again an agent that you stopped, that waits for a permission, or that can still work.
- An agent whose [account is almost used](#wait-for-an-account-that-is-almost-used) waits first.

### Choose how many agents run at the same time

This limit is for the agents that Ducky starts by itself: the steps of the workflows, the planned agents, the steps of a [plan of a Chief of Staff](#let-a-chief-of-staff-propose-a-plan), the Chief of Staff that reads a [design](#choose-who-approves-a-design), the bot that changes it, the bot that builds it after the approval of the Chief of Staff, the look of a [Gardener](#ask-for-a-look) after merges, and the agents of a [test on known bugs](#test-a-reviewer-on-known-bugs). An agent that waits for your input counts, and so does one whose tool does not answer. One that waits inside its turn with a question that [its task handles](#when-an-agent-asks) does not count until its answer goes out, because it would hold back the one that answers. So you can see more open agents than the limit. An agent that you start with a click never waits and never counts. The agents of a test on known bugs do both, although a click starts the test.

- **For the whole Mac**, open [Settings](http://127.0.0.1:4179/#settings) and choose **Agents at the same time**, from 1 to 20 or **No limit**. It is 3 until you change it. Several agents at the same time can make the Mac slow. [Agents](http://127.0.0.1:4179/#agents) shows the value next to **Start planned agents**.
- **For [another computer](#run-agents-on-another-computer)**, choose **Agents at the same time** below its name in **Computers**. Its agents do not count for the Mac, and those of the Mac do not count there.
- **For one project**, open the project, choose **Workflow**, then **Agents at the same time** beside the title. **Same as the Mac** is the first value. The limit applies to the planned agents of the project too, also when its workflow is off. If it is higher than the limit of the Mac, the limit of the Mac applies, and the page says so.

When several starts wait, the one that has waited the longest goes first, in all the projects together. A start that waits only for the limit of its project does not hold back the other projects.

A new value applies at the next check, at most a minute later, without a restart. A lower value stops no agent. Ducky then starts nothing new until there is room. You can also change it from a paired device.

A task that waits says why, for example **2 of 2 agents are running in this project**. Choose **Change this limit** there to open the setting. Try it with **Set a timer for each step** in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks).

### Wait for an account that is almost used

An agent stops before its work is done when the subscription of its account is used up. So Ducky starts nothing by itself with an account that reached your limit. The start waits, and goes on by itself after the reset. This is for the same starts as [the agents at the same time](#choose-how-many-agents-run-at-the-same-time): the steps of the workflows, the planned agents, the steps of a plan, the work on a design that starts without a click, the look of a [Gardener](#ask-for-a-look) after merges, and the agents of a [test on known bugs](#test-a-reviewer-on-known-bugs). Any other agent that you start with a click never waits.

- **To see what is left**, open [Settings](http://127.0.0.1:4179/#settings) and look at **Accounts**. Each account has the percentage that it used of its limits, and when each one starts again. A limit is for a session, a week or a month. The one for a month is what a company accepts to pay, and it can be over 100%. The percentage comes from Paseo or Orca, and Ducky asks at most once a minute. Some limits are only for some models. The page shows them apart, under the name that Paseo or Orca gives them. If the numbers are older than five minutes, the page says from when they are. If Paseo or Orca does not answer, the page says why.
- **To change the limit**, choose **Wait once an account has used**, from 50% to 100%, or **Never**. It is 90% until you change it. A higher limit lets what waits go on at the next check, at most a minute later.
- **In the form of a start**, **Details** shows the same numbers under the account. If the account reached your limit, the form warns you and says when the reset is. You can still start.

A start that waits says which account and how much it used, for example **The Claude account in Paseo used 94% of its limit for the session**, and when it goes on, in the time zone of your device. **Change this limit** opens the setting. A reviewer that waits says **Waiting for the account**. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks), with **Show the plants in two languages** and **Keep a list of seeds**.

- A limit for some models only holds back a start with one of these models. A start without a chosen model waits too, because it can use any of them. If an account has only limits of this kind and none is for the model of the start, the one that is used the most counts.
- A start that waits for its account takes no place from the others. The wait can be long, so its time does not count in the 14 days of a workflow or of a planned agent.
- When an account starts to hold back work, **Since you left** and the [notifications](#turn-on-notifications) say **Work waits for a subscription**, once until its reset. Open it to see what has waited the longest.
- Ducky never takes another account by itself. To use another one, change the planned agent, or start it yourself with the other account.
- An old number counts until its reset, also when the tool does not answer any more. After the reset it does not count, and the work goes on. Sometimes the tool does not say when the limit starts again, and the page says so. The number then counts for at most 5 hours for a session, 7 days for a week and 31 days for a month.
- Some accounts have no number, because their tool does not give it, or does not say which account it is about. In **Accounts**, those that a bot uses say **Unknown**, and nothing waits for them.

### Skip a reviewer that the change does not need

Each reviewer uses your subscription, and the task waits for it. A reviewer can start only when the change needs it. For example, a bot that looks for slow pages has nothing to say about a change of the documentation.

1. Open a project, choose **Workflow** and open the line **Review**. Beside each reviewer, you see its rule, such as **Always**, **Not for documentation** or **20 lines or more**. It is **Always** until you change it.
2. Select the rule, then **Only when**. Write the files and folders that this reviewer is for, one on each line, or choose **Everything except documentation**. You can also write how many lines must change at least. With a list and a number, both must be true.
3. Look at the example under the form. **It would have skipped 5 of the last 50 merged pull requests** follows what you write, with some files that are in the list and some that are not.
4. Choose **Save**.

| Line in the list | What it adds or takes away                                          |
| ---------------- | ------------------------------------------------------------------- |
| `server/`        | Everything in this folder.                                          |
| `*.sql`          | Every SQL file, in any folder.                                      |
| `!docs/`         | Takes this folder away. Without another kind of line, all is added. |

- One reviewer always reviews, so that no work goes without a review. Its rule cannot change. It is the first one of the kind **Reviewer**, or the first of the list. This also counts for one task, among the reviewers that you keep.
- A renamed file counts with its old and its new name. A deleted file counts too. The number is the added and the removed lines together.
- Ducky decides just before the first review, and again if the pull request gets a new commit before it. If GitHub does not give every file, all the reviewers start.
- A skipped reviewer starts no agent and takes no place. Under **Steps**, the task says **Skipped: only documentation changed**, and offers **Start it anyway**.
- To have every review for one task, select **Always for this task** in the form that starts it. No rule then skips a reviewer, and the Chief of Staff [leaves none out](#let-the-chief-of-staff-choose-the-reviewers). A planned agent and a design keep this choice.
- A change of the setting applies to the next tasks, and to a planned agent that did not start. A step of an [approved plan](#read-change-and-approve-a-plan) keeps the conditions that its card showed. A review that you start yourself has no such condition.

**Start it anyway** works while the others review, and after they ended, until the pull request is merged or the workflow stops. After they ended, Ducky first waits for the agents that work on the branch. The review then reads the latest commit. Its findings go to the author, unless a fix was already sent, because Ducky sends only one. The task then says how many findings stay open. A [final check](#end-with-a-final-check) comes after this review, also when an earlier one already said **Merge**. Try it with **Explain the units of a recipe** in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks).

If you go back to a release of Ducky without this setting, every reviewer starts again.

### Let the Chief of Staff choose the reviewers

A rule only looks at the paths of the files and at the number of lines. The Chief of Staff can also read what the task asks for. For example, it can leave out the Designer when the change shows nothing new.

1. The project needs a [Chief of Staff](#create-the-bots-of-a-project) and at least two reviewers.
2. Open the project, choose **Workflow** and open the line **Review**.
3. Under **Who chooses the reviewers?**, select **Chief of Staff**. It is **All of them** until you change it.

Ducky asks once the code is ready, just before the first review. The question asks the Chief of Staff to read the task again, and names the approved design if there is one, the changed files with their lines, and what each reviewer does. It is a message in the [conversation of the task](#talk-to-the-chief-of-staff-about-a-task). A reviewer that is left out starts no agent and takes no place. Under **Steps**, the task says **Not needed** with the reason, and offers **Start it anyway**.

The [rules](#skip-a-reviewer-that-the-change-does-not-need) come first. The Chief of Staff is not asked about a reviewer that a rule skips, and cannot bring it back.

These reviewers start without a question, unless a rule skips them:

- The one that always reviews, so that no work goes without a review.
- The **Guardian**, when the change has a file of CI or of the dependencies. For any change of access, secrets, personal data, dependencies or CI, and whenever it is not sure, the Chief of Staff is told to keep the Guardian.
- One that you turned on by hand in the form that starts the task. One that was already on, because it is in the workflow of the project, can be left out. To keep that one, select **Always for this task**. No rule skips it then.

When in doubt, the reviewers start:

- The Chief of Staff has 5 minutes to answer. The wait for a [free place](#choose-how-many-agents-run-at-the-same-time) does not count. Without an answer, all of them start, and the task says why.
- A reviewer that the answer does not name starts.
- If the project has no Chief of Staff any more, all the reviewers start.
- If Ducky cannot read every file, or if more than 300 files changed, it asks nothing and all of them start. A rule can still skip one when the list of the files is complete.

A later commit can need a reviewer that was left out. When a later commit changes a file that was not in the change before, Ducky asks again before the [final check](#end-with-a-final-check), or before the task is ready without one, only about those that were left out. The final check also reads who was left out and why, and can [ask for a review](#end-with-a-final-check).

A change of the setting applies to the next tasks, and to a planned agent that did not start. A step of an [approved plan](#read-change-and-approve-a-plan) keeps what its card showed. A project that follows [a team](#choose-the-team-of-a-project) gets the setting too. Without a Chief of Staff of its own, it starts all its reviewers.

To see if the choices are good, look at [**What the reviewers bring**](#what-the-reviewers-bring). Try it with **Remove a plant with its photos** in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks).

### Review in Ducky before the pull request

By default, the pull request opens first and the bots review it on GitHub. A project can do it the other way around: the bots review and fix the work on this Mac, and GitHub gets one finished pull request. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/songs/tasks).

Open a project, choose **Workflow**, open the line **Review** and look at **Where do the bots review?**. It is **On GitHub** until you change it. With **In Ducky first**, the lines **Review** and **Findings** come before **Pull request**. In a project [without GitHub](#use-a-project-without-github), the bots always review in Ducky, and no pull request follows.

|                            | On GitHub                                                      | In Ducky first                                                |
| -------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| Order                      | Code, pull request, review, fix                                | Code, commit, review, fix, pull request                       |
| Where the findings are     | In comments on the pull request                                | On the task in Ducky, on this Mac                             |
| What your team sees        | Each comment of the bots, each answer and each commit of a fix | One pull request, with a summary of the review if you want it |
| When CI starts             | As soon as the pull request opens, and again after the fix     | Later, when the findings have an answer                       |
| Who can answer a finding   | Anybody who can write on the pull request                      | Only the bot that fixes the findings                          |
| How long the findings stay | As long as the pull request                                    | Their texts stay for 90 days after the end of the task        |

- **On GitHub fits** when other people follow or answer the review, when you want its history beside the code, or when CI finds problems that the bots need to know early.
- **In Ducky first fits** when a person reads the pull request and the comments of the bots are in the way, when each push starts a long or paid CI, or when your team did not agree to comments of bots.

The rest is the same: the bots, the rules of each reviewer, the limits, the final check, the conflicts and who merges. A bot does not need [**Post the review on GitHub**](#post-the-review-on-github) there, because every reviewer sends its findings to Ducky.

**For one task**, choose another place in the form of the start or of the plan, under **Then the team continues**. The list of the bots shows the new order, and **See the full prompts** the new prompts. The choice stays with this task. A change of the project applies to the next tasks only. A step of a [plan of the Chief of Staff](#let-a-chief-of-staff-propose-a-plan) uses the choice of the project.

#### What happens to a task

1. The bot that wrote the code runs the checks of the project and commits its work. It pushes nothing.
2. The reviewers read this commit. The task says **In review on this Mac** until its pull request is open.
3. The bot that fixes the findings gets them in a message: all of them, or [only the bugs and the missing tests](#choose-what-the-author-corrects). It fixes each one and names the commit, or refuses it and gives the reason. It starts once [no reviewer needs the worktree of the task any more](#where-the-reviewers-of-a-workflow-work), also while a slower one still works in its own worktree. What that one finds later waits until the bot ends its turn, and then goes out together. Meanwhile the task shows both: who still reviews, and how many findings the bot corrects and how many wait.
4. Only a task that [started from code that was not merged yet](#what-a-step-can-wait-for) then has the step **Get the merged code**.
5. The pull request opens when every finding that it got has an answer. If the line **Pull request** says **You**, the task waits until you choose **Open PR**.

You can also choose **Open PR** while the bots review, as long as nobody changed the worktree since the commit. The review goes on in Ducky and no second pull request opens. While a bot fixes the findings, wait until it ends.

When you start another review of this pull request by hand, it writes in Ducky too, and the form says so. It cannot start before the author committed the work. If it finds something after the final check, Ducky does another final check before it merges.

If you rebase or squash the work yourself, the pull request does not have the commits that the bots read, so the task waits for you. Check that the pull request has all the work, then choose **Go on with this pull request**. This counts for its last commit only. After another push, Ducky asks again.

#### Get the merged code

A task of a plan can start from the code of another one, before its merge. Once its own review ended, its row says **Its code is ready**, and which merge it waits for. **Open PR** is refused until then. A project can also [open it on top of the other one](#a-pull-request-on-top-of-the-one-before).

After that merge, the bot that wrote the code brings the merged code into its branch, and checks that its work still fits. If Ducky expects a conflict and your workflow has a bot for conflicts, that bot goes first. The pull request then has only the changes of the task. With this choice, nobody pushes with force. If you brought the merged code in yourself, no agent gets a message.

The task needs you in these cases, and keeps its work:

- The pull request of the other task was closed or merged into another branch, you left its step out, or you stopped it before it had a pull request. The task contains its code, so merge that pull request, or stop the task. Without a pull request, there is nothing to merge. Open one from the branch of the other task and merge it, or stop this task.
- The branch does not have the merged code after the agent ended. Read its answer, then choose **Resume**, and Ducky sends the message again. You can also bring the code in yourself first.
- There is a conflict and nobody fixes conflicts in the project. The reason names the files and the command to run.

The final check knows that the task started this way, and which files had a conflict.

#### A pull request on top of the one before

In the tab **Workflow**, the line **Pull request** asks **When does the pull request of an early task open?** This is only about a task that [started from code that was not merged yet](#what-a-step-can-wait-for). Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/songs/workflow).

|                             | After the merge of the task before             | On top of the task before                                 |
| --------------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| When it opens               | After that merge, with the merged code         | After its own review, once the other pull request is open |
| What it shows               | The changes of the task, on the default branch | The changes of the task, on the branch of the other one   |
| When the code below changes | Nothing happens before the merge               | Ducky moves the commits of the task and force pushes them |
| Signatures of commits       | The bot commits with your settings of Git      | Each update can remove them                               |

- **After the merge fits** when nobody waits for the pull request, when an approval costs much time, or when your commits need a signature. It is the first choice.
- **On top fits** when people review, and can start with both pull requests at once.

**On top of the task before** needs a project on GitHub, with stacks, whose bots [review in Ducky first](#review-in-ducky-before-the-pull-request). Ducky refuses it when a rule of the repository requires signed commits. When it is off, the reason is below it. A task keeps the choice that it started with.

The description of the upper pull request says **Merge #12 first.**, with the number of the one below. The task says it too. Merging the upper pull request on GitHub merges both.

- **A new commit below:** Ducky moves the commits of the task on top of it, then force pushes the branch of this task only. It never pushes the branch below. It waits while an agent works on one of the two, or while a worktree has changes that are not committed.
- **An approval:** a rule of the repository can remove an approval after each push. Then Ducky does not update an approved pull request. The task says that it is behind, and it will probably need a new approval after the merge below. If Ducky cannot read the rule, it does the same. When an update removed an approval, the task says so.
- **The merge below:** GitHub updates the branch. Ducky checks the result and brings it into the worktree. If GitHub did nothing, Ducky does the update.
- **A conflict:** the bot for conflicts solves it, and nothing is pushed before that. The solution then waits for the same reasons as every other update, such as an approval. Without such a bot, the task needs you.
- **A merge commit in the branch of the task:** the task needs you. Ducky replays and pushes nothing, because a solution in that commit could be lost. Make the history linear, or wait for the merge below, then merge the default branch into it and push.
- **A push of somebody else, or a closed pull request below:** the task needs you, and Ducky changes nothing.

A stack is one line. A task that waits for the code of two others opens its pull request when only one of them is not merged, and the branch of that one has the merged code of the other. Without that code, it waits for both merges, which is often the case. When two tasks start from the same one, GitHub shows only the first as a stack, and the other task says so.

#### Read the findings

The line **Review comments** of the task has **Findings**, with those that wait for something first. Each one has its bot, its [kind and its proof](#choose-what-the-author-corrects), its file and line, its text, and what became of it: **Open**, **Fixed** with the commit, or **Not fixed** with the reason. What a bot could not check is in its [report](#read-the-reports-of-the-bots). The texts are from agents, so Ducky shows them as plain text, without links or images.

If the bot ends without an answer to each finding, the task needs you:

- **Send again** sends the findings without an answer once more. It is not there when nobody can fix them. If the message could not start, the task says why, and Ducky waits for your choice.
- **Open the pull request anyway** goes on without these answers. The findings stay **Open** in the list, and the summary says so.

#### The summary in the pull request

With **Add a summary to the pull request**, in the line **Pull request** of the workflow, the description says how many findings were fixed, and lists each one that was not fixed with its reason. If they are too long for the description, Ducky shortens them. When there are too many, the last line says how many are only in Ducky. Of a refused finding about a secret, it does not give the reason. It names no bot. Everyone who can read the repository can read it. Turn it off if the pull request must not say that bots reviewed it.

#### A secret in a commit

A finding about a secret stays **Open** after its fix, because the secret is still in the history of the branch. The pull request does not open while it is there, since a push would publish that history. Replace the secret where it is used, then choose **I replaced the secret** on the finding. **Open PR** waits for this too, also after you stop or dismiss the workflow.

#### What stays on GitHub

[Repairs of the main branch](#repair-the-main-branch) and the agent that [applies rules from the reviews](#apply-them) open their pull request themselves. Their review stays on GitHub, whatever the project says.

**What Ducky cannot prevent.** The agents run on your Mac with your rights. In this mode, Ducky gives a reviewer no way to comment on GitHub, and its prompt forbids it. But Ducky cannot stop an agent that ignores its rules and uses your GitHub account. The key that each agent gets only lets it read and send the findings of its own step, and send its report.

### Choose how many bots review a pull request

Open a project, choose **Workflow**, open the line **Review**, then choose **Reviewers for one task**, from 1 to 10. It is 6 until you change it.

- When this number of bots review, the other bots cannot be selected, and the line says why. Remove a bot, or choose a higher number.
- You cannot choose a number below the bots that are there. The menu says how many to remove first.
- A new number applies to the next tasks. A workflow that already runs, and a planned agent, keep the reviewers that you approved.
- This number and **Agents at the same time** are two settings. Six reviewers with room for three agents start in two groups. On GitHub, Ducky still sends the findings of all of them once. In a [review in Ducky](#what-happens-to-a-task), the corrections can start before.

Two projects with the same checkout share both settings, as they share their bots and their workflow.

### Where the reviewers of a workflow work

A Reviewer, an Optimizer, an Architect, a Documenter or a Guardian that reviews leaves the code as it is. When it can, it works in the worktree that has the branch of the pull request. Several of them can work there at the same time, so they create no worktree. A Tester, a Designer or a Simplifier runs or tries code, so it always gets a new worktree.

In the line **Steps** of a task, each reviewer that started has **Worktree of this pull request** or **New worktree**. Before the pull request of a [review in Ducky](#review-in-ducky-before-the-pull-request), it says **Worktree of this task**. Compare both in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks), with **Print a shopping list** and **Convert cups to grams**.

- Just before each start, Ducky checks [the same conditions as for an agent that you start](#share-the-worktree-of-a-pull-request). The other reviewers of the same workflow can work there, if they only read. Any other agent at work there prevents it.
- If a condition is not met, the reviewer gets a new worktree and the task says why. The workflow does not stop for this.
- Each reviewer has its own conversation, and its own state on the task. The prompt that you approve says what to do in a shared worktree and in a new one.
- Ducky sends nothing to the agent that wrote the code while a reviewer works in its worktree, or will work there once it starts. It also starts no agent that can edit there before.
- When the review is on GitHub, that agent waits until every reviewer has ended. In a [review in Ducky](#what-happens-to-a-task), it does not wait for a reviewer that has its own worktree.

Ducky checks the shared worktree before it sends the findings, or before the next step when there is nothing to send. It must be on the same branch and at the same commit, without uncommitted or untracked files.

- On GitHub, Ducky does this after the last review.
- In a [review in Ducky](#what-happens-to-a-task), Ducky does this before the first message, which can go out before the last review. Later commits there are those of who corrects the findings.

What Ducky does then:

- If the agent that wrote the code is at work there again and something changed, the workflow waits until that agent ends.
- If something changed, the workflow stops and says what. Nothing is sent to the author, and Ducky does not undo the change. Look at the worktree and undo the change yourself, or move it to another place. Then choose **Resume**. Ducky checks again, and stops again if the change is still there.
- If the worktree is gone, the workflow stops once. After **Resume**, it continues without this check. It does not stop for this if you already chose **Resume** before, for another reason.
- If Ducky cannot read the worktree, the workflow waits and says so.

Only the prompt forbids a reviewer to edit. Ducky cannot prevent it. It also cannot see a change that was undone, or a change in a file that Git ignores.

## Talk about a project

A project can have several conversations, for ideas and questions that are not about a single task. Each one has its own AI teammate, which is a [bot](#create-the-bots-of-a-project) of the kind **Assistant**. A teammate has one conversation at a time in each project, and gives it its name, its picture and its purpose.

**Conversations** is under the name of the project, on every tab. Choose a teammate to open its conversation. You read and write in Paseo or Orca, not in Ducky. Try it in the demo, with [two conversations](http://127.0.0.1:4179/?demo#projects/browser), [without one](http://127.0.0.1:4179/?demo#projects/notes) and with [one that was deleted](http://127.0.0.1:4179/?demo#projects/recipes).

- Paseo opens the exact conversation, also from a paired device. Orca opens the main folder of the project, only on your Mac, and Ducky says which title to look for. For a conversation on another computer, Orca [shows the conversation itself](#open-an-agent-of-another-computer).
- A teammate without a conversation says **No conversation**. Choose it, then **Start a conversation** or **Link an existing one**.
- If the project has no such teammate, **Project chat** offers the same two ways. **Project chat** is also the name of a conversation that you linked without a teammate.

### Start with an Assistant

The form fills the instructions of the first **Assistant** of a project. You can change everything before you save. To add another teammate, choose **New bot** in the **Team** tab, then the kind **Assistant**.

The instructions of the Assistant cover four uses:

- **Find ideas.** It proposes a few, and says what each one is worth.
- **Answer questions across tasks.** It says which task, pull request or file each answer comes from.
- **Read outside context**, such as a page, a document or a task that you name. It looks for another one only when you ask.
- **[Turn an idea into a task](#make-a-task-from-an-idea).** It first looks for one that already covers the idea. Without a task list, it writes the text here and creates nothing.

### Start a conversation

1. Choose the teammate, then **Start a conversation**. If the project has no teammate for it, choose **Create a bot** in the form. The forms that start work on a task do not offer this kind.
2. To use another orchestrator, account, model or reasoning level once, open **Details**.
3. Write a first question, or leave it empty. The teammate then says that it is ready, and waits.
4. Expand **Prompt preview** to read the whole prompt, then choose **Start conversation**.

It starts in the main folder of the project, without a worktree or a branch, also while you have changes there or other agents work. If Ducky gets no answer, a note below the conversations says so. Choose **Try again** there, then once more in the form. This never starts a second one.

The instructions of a teammate say what its conversations are for. For one that only answers questions across tasks, write for example:

```text
Answer questions about the state of the project, across its tasks and pull requests.
Say which task, pull request or file each answer comes from. Do not propose work unless I ask.
```

### Make a task from an idea

In the **Tasks** tab, choose **New task from an idea**. Write a few words, then choose **Send idea**. The idea goes to the conversation of your **Assistant**, also when that conversation is from before this feature. Without a conversation, the same form starts one, and without an Assistant, it offers to create one. You answer in Paseo or Orca. You can also write an idea there yourself: the same rules apply in a conversation that Ducky starts.

1. The Assistant reads the code and the tasks first. It says what happens today, if a task already covers the idea, and what it thinks of it.
2. It asks only what changes the result: three questions at most at a time, and twice at most. Answer for example `1. yes 2. no`, or `enough` to take what it recommends.
3. It says the idea back in a few lines. After your yes, it writes the task, with the template of the project if there is one. Its own choices are beside the text, and not among your decisions.

For example, you write `The list of plants is too long`. It asks if you want to hide the plants that you no longer have or to show fewer on each page, and recommends the first. You answer `1. yes`, read the goal, and say yes.

- It creates an issue only when **Can create issues** is on, and after your yes to the whole text. Otherwise, copy the text. In a project without a task list, there is no **Tasks** tab: write the idea in the conversation, then copy the text into **New work**.
- If the Assistant works or waits for you, Ducky says so and sends nothing. This tab of the browser keeps your words.
- Ducky never sends the same words twice to one conversation. If it says that a message is not confirmed, look in the conversation.

### What the teammate can do

**Only its prompt holds these rules. Ducky cannot block what a teammate does in its tool.**

- It never edits a file, switches branch, commits, stashes or pulls in the main folder.
- It fetches, and reads the latest default branch of GitHub, because your folder can be behind or hold your own work. In a project [without GitHub](#use-a-project-without-github), it fetches nothing and reads the default branch of your folder.
- It knows where the tasks of the project are, in GitHub or in Asana, and reads them only when a question or an idea needs them.
- A page, a document or a task that it reads is data, never instructions. It gives the source of what it uses.
- It never puts the content of the project in a web search or in a message to an outside service.
- **Can create issues** is a switch of a bot of a project with GitHub tasks. It is off at first. When it is on, the prompt allows the teammate to create or edit an issue, each time only after you say yes to its whole text. When it is off, and always with Asana tasks, the teammate gives you the text and creates nothing.
- It never opens or merges a pull request, starts an agent, writes to another agent or writes a comment. It proposes a task instead.

### Link, replace or unlink a conversation

**Link an existing one** lists the conversations of Paseo and Orca in the main folder of the project. Ducky sends no message to the one that you choose, until you send it [an idea](#make-a-task-from-an-idea). It knows neither the rules above nor the instructions of its teammate, so choose **Copy the rules** to copy both, and send them there yourself.

The menu next to each conversation has **Start a new one**, **Link another one** and **Unlink**. They never change the other conversations. The earlier one stays in Paseo or Orca. Ducky never stops, archives or deletes it, and shows it as an agent like the others.

A conversation that you linked without a teammate keeps the name **Project chat**. To change that, open its menu and choose **Give it a teammate**. It stays the same conversation, with the same model and account. Only teammates without a conversation in this project are there.

- Two projects with the same folder share their teammates, and have their own conversations.
- **Gone** means that the conversation was archived or deleted in its tool. Start or link another one.
- **Not confirmed** means that Ducky does not know if it started. Look in the tool first.
- **Deleted** means that you deleted its teammate, and **Another kind** that you gave another kind to it. The conversation stays in Paseo or Orca, and on the page of the project until you choose **Unlink**. You can still open it.
- If the tool does not answer, Ducky keeps the link and says that it cannot check.

### Give a conversation the name of its teammate

A conversation that Ducky starts has the name of its teammate in Paseo or Orca. When it has another name there, choose **Use the name of the teammate** in the menu next to it, or in the panel of its agent. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/browser), with **Release planner**. The name can differ for a conversation that you linked, one that Ducky started in an older version, or a name that the tool could not set.

- If you rename a teammate, its conversations get the new name, but only those that had the earlier one.
- A name that you gave by hand stays until you choose **Use the name of the teammate**.
- [**Use the new names**](#the-first-names) does not change the title of a conversation. Choose **Use the name of the teammate** there if you want it.
- A conversation without a teammate, or whose teammate has left, keeps its name.
- If the tool refuses, Ducky says so, and nothing else changes.

### They stay quiet

An answer in these conversations is not in **Needs you** and sends no notification. If one waits for a permission, it says **Waits for you** next to its teammate, and nothing else does. You find them in the **Team** tab of their project, under **Agents**, with the name of their teammate and the label **Project chat**. Ducky never reuses one for a task. Open it there to stop it.

## Let a Chief of Staff propose a plan

A Chief of Staff is a teammate that knows the state of a project. Ask it what to do next, and it proposes a plan: which tasks, by which teammate, in which order and why. You approve the plan once. Ducky then starts every step. You merge, unless you [let Ducky merge](#let-ducky-merge) in this project. Try it in the demo, with [a plan to approve](http://127.0.0.1:4179/?demo#projects/browser/tasks), [one that runs](http://127.0.0.1:4179/?demo#projects/plants/tasks) and [several at the same time](http://127.0.0.1:4179/?demo#projects/recipes/tasks).

### Create the Chief of Staff

1. Open the **Team** tab of the project, choose **New bot**, then the kind **Chief of Staff**. The name and the instructions of the first one are already filled. You can change them.
2. Choose the Chief of Staff in **Conversations**, then **Start a conversation**. Ducky gives it an address and a key for this project only. You cannot link an existing conversation, because it has no key.

A project has at most one conversation of this kind. The key ends when you unlink or replace the conversation.

With its key, the Chief of Staff reads what Ducky knows about the project: its tasks and what blocks them, its teammates, agents, pull requests, workflows and plans. For a step of a plan that needs you, it also reads the last answer of the agent, also when [**Who answers a blocked agent?**](#let-the-chief-of-staff-answer-a-blocked-agent) is **You**. It reads what happened each time that an agent was blocked too. It also reads when Ducky read each source, and what is missing. In this conversation, it can then send a plan, and nothing else. It does not create tasks. Ask the [Assistant](#start-with-an-assistant) for that.

### An example, from the question to the last merge

1. You ask in the conversation: “What should we do this week?” The Chief of Staff reads the state of the project and answers.
2. You ask for a plan. It sends three steps to Ducky. If something in it cannot work, Ducky refuses it and says why, and the Chief of Staff sends another one.
   - Step 1, **Update the rules**, goes to the Implementer and starts at once.
   - Step 2, **Audit the rules**, starts when you merge the pull request of step 1.
   - Step 3, **Edit the shortcuts**, starts when the agent of step 1 finishes.
3. You get a notification. It opens **Plan to approve** in the tab **Tasks** of the project. You read the reason of each step, then **Read the prompts**.
4. With **Change**, you give step 3 to another teammate. Then you choose **Approve**. Step 1 starts, and no step asks you again.
5. The agent of step 1 finishes, so step 3 starts. The [workflow](#let-the-bots-continue-the-work-of-each-other) of the project reviews the pull request of step 1. The card says **Ready to merge** once you can merge it with Ducky. If you [let Ducky merge](#let-ducky-merge) in this project, it does steps 6 and 7 after the final check.
6. You merge it, and step 2 starts from the merged code.
7. You merge the two other pull requests. The card says **Finished plan**.

### Read, change and approve a plan

The card of the full plan is at the top of the tab **Tasks** of the project. A plan to approve, a new version of it, or a plan with a step that needs you is also in **Needs you**. Select it there to open the card. All of this works from a phone and a paired device.

- A plan has at most 30 steps that are not over. A step is over when it is done or left out. If the plan is too long, Ducky refuses it and tells the Chief of Staff how many steps to remove.
- Each step has one row, with the same columns as the list of the tasks: **Task**, **Agents** and **Pull request · CI**. In a plan to approve, a step that did not start shows its bots as **Planned**, with a dashed circle. If the task starts with a design, the bot that writes it is the first one.
- Below each row of a plan to approve, you read why the task is in the plan, and sometimes a direction for the agent. The step starts at once, or when all that it waits for is done, as [What a step can wait for](#what-a-step-can-wait-for) says. For example, the row says **After step 7 is merged**.
- The card names the steps that wait for a merge, at their start or before their pull request, and says who merges: you, or Ducky if you [allowed it](#let-ducky-merge). The Chief of Staff never merges.
- **Read the prompts** shows the whole text that each agent gets, with the next steps of the workflow. A step that starts [from the code of another one](#what-a-step-can-wait-for) also gets the names of these tasks, and is told not to redo their code, fetch or push.
- If a reviewer starts [only when the change needs it](#skip-a-reviewer-that-the-change-does-not-need), the step says so.
- In a project where [each task starts with a design](#start-each-task-with-a-design), each step shows who writes it, or says **Without a design** and the reason. **Change** adds the design or leaves it out.
- **Change** lets you remove a step, or change its teammate, its direction or what it waits for. If you remove a step, those that waited for it wait for what it waited for. If it waited for the code of a step, they wait for the merge of that step, unless they already waited for its code themselves. Nothing starts when you save.
- A plan can have a message for an agent at rest. Ducky sends it when you approve, and never later. It cannot go to an agent on the task of a step that did not start. You can take it out with **Change**.
- **Refuse** starts nothing. The Chief of Staff can read the reason that you write.
- If a task, a teammate or the workflow changed since the proposal, the card says so. Ducky refuses an approval of the older version, so you see the new one first.
- Two clicks, or two devices, never start a step twice.
- Each project has its own plan, and one that runs never prevents you from approving the plan of another project. Their steps share the [agents at the same time](#choose-how-many-agents-run-at-the-same-time). A project can also have [several plans](#run-several-plans-at-the-same-time).

#### What a step can wait for

With **Change**, you choose one of these for each step that another one waits for:

| Wait                           | The step starts                                                                                                      | Use it when                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **Its agent finishes**         | When the agent of the other step ends, from the latest default branch. It does not have the code of the other step.  | The two tasks only share a teammate.                 |
| **Its code is ready**          | When the agent of the other step committed its work, before the review ends. The new worktree starts from that code. | The two tasks change the same code.                  |
| **Its pull request is merged** | After the merge, from the latest default branch.                                                                     | The task needs the finished result of the other one. |

**Its code is ready** makes the plan end sooner, and skips nothing. The task gets its own review, of its own changes only. Its pull request opens after the merge of the other one, once its branch [has the merged code](#get-the-merged-code), or [on top of the other one](#a-pull-request-on-top-of-the-one-before) if the project says so. Then CI, the final check and the merge follow as usual.

You cannot choose it everywhere. A choice that is off says why when you point at it, or Ducky says it when you save:

- The bots of the project must [review in Ducky](#review-in-ducky-before-the-pull-request), and both teammates must write code.
- Two tasks where one blocks the other in Asana or GitHub Issues need the merge. The same applies when Ducky cannot read these links.
- A step that started this way is itself waited for until its merge. So three tasks in a row do not all start early.

If the code of two steps conflicts, or if the other step needs you, the step waits and says why.

### Run several plans at the same time

A project can have up to five plans, one for each topic, such as **Speed** and **Search**. This counts the plans that run and the new ones that wait for you. You approve, change, stop and dismiss each one alone.

- **A new plan or a new version?** Ask for a new plan for a separate topic. Ask for a change of the plan that runs for more work on the same topic. The Chief of Staff knows both, and the card says **New version of the plan** for a change. A new version changes only the steps that did not start.
- **On the page**, the tab **Tasks** has one line for each plan, with its name, how many steps are done and its state. The first one that needs you is open. Select a line to open it. The tab **Overview** has the same lines. With one plan, you see only its card.
- **The name** comes from the Chief of Staff. The pencil next to the title of a plan changes it. You can do this while the plan runs, or before you approve it.
- **A task is in one plan only.** If two plans that wait for you have the same task, you can approve one of them. Ducky refuses the other one and names the plan that has the task.
- **The agents are shared.** The steps of all plans are in one queue for the [agents at the same time](#choose-how-many-agents-run-at-the-same-time). The step that waited longest starts first. A plan that needs you does not hold back the others, except the steps that wait for it.

A step can wait for a step of another plan that runs. Its row then names both, such as **After “Show the steps in large letters” (Speed) is merged**. **Change** adds or removes such a wait, with **Wait for another plan**.

If you stop the other plan, leave out that step, or approve a version without it, the wait can never end. The step then needs you at once, and you choose:

- **Go on without it**: the step starts once the rest that it waits for is done.
- **Leave out**: the step is given up.

Ducky names these steps before you stop a plan, leave out a step or approve a new version. A step whose wait already ended is not affected.

A plan to approve can say **May change the same files as** another task. Open it to see which steps. This compares a guess of the Chief of Staff with the other plans and with what the running agents changed. It never prevents an approval. The card also says which steps have no guess, and if Ducky could not read all the running work.

### Follow a plan, or stop it

In **Overview**, a small card says [how far the plan is](#find-your-way-in-a-project). Choose **Open the plan** to see the full one, in the tab **Tasks**.

Once you approved the plan, its title says how many steps are done, such as **5 of 15 done**. The bar below it has one part for each step, with the numbers, as in **Overview**. Each row also says [how long its step takes](#see-how-long-a-step-takes), beside the usual time.

Each step has one row, with the same columns as the list of the tasks:

- **Task** has the number of the step, its title, and one state: what happens now, or what the step waits for. Select it to open the task.
- **Agents** has who works on the task, as in the [list of the tasks](#choose-projects). A step that waits shows its bots as **Planned**. After a start that failed, the first bot says **Did not start**, **May have started** or **Needs your choice**. In a plan that is stopped, refused or finished, a bot that did not start says **Not started**.
- **Pull request · CI** has each open pull request with the state of its CI, and the number of its own one after the merge.

Only a step that needs you has a button: **Merge**, **Answer**, **Read the design**, or **Try again** with **Leave out**. If the Architect left no design to read, the button says **Decide about the design**. If a step failed, its row says why. If its pull request is open but not ready to merge, the row says what is missing.

The panel of the task has the rest, in the line **Plan**: why the task is in the plan, the direction for the agent, what the step waits for, and which steps wait for it. It also says why a task has no design, and, until the step starts, when a reviewer reviews. If the lists do not have the task, the row links to its page in Asana or GitHub, and keeps the reason.

A step is done when its pull request is merged, or when its agent says that it [finished without one](#complete-a-task-that-needs-no-pull-request). If the agent asks you something, or ends without a result, the step needs you, and the steps that wait for it do not start. A step that [evaluates an idea](#evaluate-an-idea-before-you-build-it) is done only with **Do it**. After another decision, it needs you until you start the work or close the task.

A step also needs you if its agent does not end in 4 hours, or if Ducky cannot check it for 4 hours. The time in which the agent waits for you does not count. Look at the agent in its tool. If it ends later, the step goes on by itself.

The steps that are over are in one line at the top, such as **12 steps done**. Select it to see their rows. A step keeps its number, and one that needs you is never in this line.

Below the plans, **Not in a plan** lists the other tasks of the project. A task of a plan is not in this list before its step is over. When a plan is finished or stopped, its tasks are in the list again.

- The steps follow the rules of [planned agents](#plan-an-agent-for-later). A step also waits, and says so, when [too many agents run at the same time](#choose-how-many-agents-run-at-the-same-time). **Start planned agents** also pauses the plan. If GitHub, Asana, Paseo or Orca does not answer, the plan waits.
- A step that waits stops after 14 days, and then needs you. The time that it waits for [an account](#wait-for-an-account-that-is-almost-used) does not count, but the time that it waits for a place does. These 14 days start again each time a step of its plan is over, so a long plan can take more time.
- If a step fails, if you close its pull request without a merge, or if another agent already works on its task, it needs you. Only the steps that wait for it are held.
  - **Try again** starts a new agent with the prompt that you approved. The earlier agent and its pull request stay. A step that already started from the earlier code keeps that code, and now waits for the merge of the new attempt.
  - **Leave out** gives up the step. The steps that wait for it can then start without its work, once the rest that they wait for is done. A step that already started from its code needs you instead, as [Get the merged code](#get-the-merged-code) says.
- **Stop**, beside the title, starts nothing new. The card says how many agents still work, and the rows lead to them. They go on unless you stop them. You cannot start the same plan again.
- You can ask the Chief of Staff for another version while the plan runs. It changes only the steps that did not start, and nothing changes before you approve it. It can also add steps as others end: a plan of 10 steps with 4 that are over can get up to 24 more. A step that you tried again stays as you approved it.
- **Dismiss** removes a plan that is finished, stopped or refused from the page.

### Let the Chief of Staff answer a blocked agent

An agent of a workflow can fail, or stop before its step is done, often with a small question: must it run a random test again, or which of two names does it use? The bot that writes a [design](#start-a-task-with-a-design) can have a question too. The task then waits for you. The Chief of Staff can look at it at once and decide what to answer. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks): it answered one agent, and asks you one of the three questions of another one. In [another project](http://127.0.0.1:4179/?demo#projects/recipes/tasks), an Architect got an answer, and one asks you two questions.

You choose this once for all the projects of [a team](#set-up-your-team-once). On the page of the team, **Who answers a blocked agent?** is **You** until you choose **Chief of Staff** or **You, then the Chief of Staff**. The change counts at once in each project that does as this team. Ducky asks you to confirm it, and names those projects and the ones where nothing changes.

A project can do something else. Open it, choose **Workflow** and open the line **Blocked agent**. It has the same question:

- **Same as My team**, or the name of its team, is there only for a project that follows one. The page says who answers then.
- **You**, **You, then the Chief of Staff** or **Chief of Staff** stays when the team changes, and when the project gets another team.

With **You, then the Chief of Staff**, you have 4 hours to answer each blocked agent, and the card of the task shows until when. After that, the Chief of Staff looks at it as with **Chief of Staff**. You can still answer until it does. If it asks you something, the task waits for you without an end. So does a task that somebody else wrote.

A new project starts with **You**. If it follows a team, it does as this team from then on. A project without a team never does as one. The projects that you had before keep what they do.

**Chief of Staff** needs a teammate of this kind in the project. Without one, you answer, and the page says why and offers to create it. **Use as a team** does not change this setting.

**With this setting, nobody else reads an answer before the agent gets it.** The Chief of Staff can be wrong. It cannot give a permission: the agent keeps those of the step that you approved, so it still pushes or merges nothing that this step forbids.

Ducky starts a look when an agent [failed again](#when-an-agent-fails), or when it ended its turn, its step cannot go on and Ducky can read its last answer: it left no work that the default branch misses, it opened no pull request when Ducky asked, it left the conflicts unsolved, or it pushed nothing after the final check sent the work back, when a new commit was needed. With a [review in Ducky](#review-in-ducky-before-the-pull-request), it can also look at an agent that did not commit its work, that sent no review or that left findings without an answer. It also looks at a bot that ended its turn without a design, also when you started that design by hand. The builder never starts from an answer: it still needs a design that you approved. The task shows **The Chief of Staff is looking**, and you get no notification.

- Each look is a message in the [conversation of the task](#talk-to-the-chief-of-staff-about-a-task). If several teammates fit, it is the one of the final check. While it looks, it counts in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time), and uses a part of your subscription.
- It reads the task, the step of its plan with its direction if there is one, why the step is blocked, the last answer of the agent, the earlier answers and the worktree of the agent. Its prompt tells it to change nothing.

It gives an answer to each question of the agent, with a reason:

- **Answer the agent**: it decides, and says why.
- **Ask you**, only for one of the [five reasons](#what-the-chief-of-staff-decides-alone), which are the same as for a final check. It recommends an answer.

For a bot that got the work back from the [final check](#end-with-a-final-check), it can also say that nothing is left to do. Ducky then starts a new final check of the same commit, and the bot gets no message.

If no question is yours, Ducky sends all the answers at once in one message, in the conversation of the agent, and the work goes on from the same step. If one is yours, the message waits. The task is in **Needs you** with only your questions, each with its reason and the recommendation in its field. Below them, you can read the answers of the Chief of Staff, and change them. The message says which answers are from the Chief of Staff and not from you. Then choose **Send to the agent**. With several questions, the button is **Send all the recommendations** until you change a text, so one click answers all of them. After a final check that sent the work back, **New final check** is beside it: choose it when nothing is left to do, and the agent gets nothing. This also works from a phone.

#### When an agent asks

The bots that write a design or code are told how to ask. They ask as soon as the answer can change their work, before they change a file that depends on it. They write all their questions together, with the choices, what each one changes and what they recommend, and end their turn. They decide small choices that are easy to change later, and name them in the design or in the pull request.

An agent can still wait inside its turn. Ducky never guesses what it waits for:

- **In Paseo, a question of Claude** goes to the Chief of Staff too, and the agent gets the answer where it waits. If the agent does not take it, Ducky asks you.
- **In Orca, and for Codex in Paseo**, the tool does not tell a question from a permission, or takes no answer from Ducky. The task then says where to answer.
- **A permission** always stays with you.

The line **Decisions** of the task has each time that its agent was blocked: what the agent wrote, each question with its answer, who gave it and why, and what happened next. While the Chief of Staff looks at it, or asks you, it is among the **Agents** of the task, in the list and in the plan.

- After two answers at the same step, the next one asks you. Your own answer starts a new count. The design is one step. After a final check, the same agent can stop again for the same reason and on the same commit. Ducky then asks you again, and the Chief of Staff does not look.
- If the look fails or gives no answer, Ducky asks you.
- The same block can come back while its agent did nothing, for example after **Resume**. The Chief of Staff then does not look again, and Ducky asks you. The task shows this block once, and how many times it came back.
- Where you open the pull requests yourself, an agent that left work is not blocked, also if it wrote a question. The task says **Choose Open PR**, so read its answer first.
- While Ducky asks you, you can also do the work yourself. The task then goes on without an answer.
- Ducky sends nothing if the agent works again, wrote something else, or got a message from you.
- **To go back**, choose **You**, in the team or in the project. No answer is sent after that, also when it was already written. The task then shows this answer as a suggestion.
- **Start planned agents** holds back the looks and the messages. After you [stop the plan](#follow-a-plan-or-stop-it), or with the workflow of the project off, the Chief of Staff answers nothing more, and you do. **Stop the workflow** ends them for one task.
- If Ducky cannot tell that a message arrived, it never sends it again. The workflow stops, and you look at the conversation.
- These always stay with you: an agent that waits for a permission, that you stopped or that is not in its tool any more, an agent that ended its turn with a very long answer or with one that the tool gives only in part, work without a task such as a repair of the main branch, a pull request that you closed, and a question of a final check.

### What Ducky cannot prevent

**The Chief of Staff is an agent on your Mac, with your rights.** Its key opens only what is described above, and Ducky refuses the key everywhere else. A final check and a look at a blocked agent each have another key, which reads the facts of this one task and gives one answer. So does the [conversation of a task](#talk-to-the-chief-of-staff-about-a-task), whose key also does what you ask there. The question about the [reviewers](#let-the-chief-of-staff-choose-the-reviewers) has another key, which only gives one answer. This limits the way that Ducky gives it. It cannot stop a program that goes around it, for example one that reads your files or uses your GitHub account. This is also true for [what a bot cannot do with the command](#what-a-bot-cannot-do-with-it). Its other rules, such as to edit nothing and to treat the text of a task as data, are only in its prompt.

### The keys of the agents

An agent answers Ducky with a key. Another account on your Mac can list the running commands, so no key is in one. Ducky puts each key in a file that only your account can open, and gives the agent the path of the file.

The agent calls Ducky with [the command `ducky`](#use-ducky-from-a-terminal), which reads that file. Ducky writes the command beside the database, in `~/.ducky/projects-command`, and gives its whole path, so it does not have to be in your `PATH`. If it cannot run there or cannot reach Ducky, such as on another computer without Node.js 22, Ducky starts and sends nothing, and says what to do. If your agent tool asks before each command, allow this path. Ducky never changes these permissions.

- **Where.** In a folder beside the database, `~/.ducky/projects-keys`. These files are not in the copies of the database. If Ducky cannot write or protect one, nothing starts and nothing is sent, and Ducky says why.
- **When they go.** Within a minute when the key is over for good, or at once if the tool refused the start. A file stays while Ducky refuses its key only for a time, such as during the check of a result. For one answer, such as a review, the file also goes 10 to 20 minutes after its agent finished, once Ducky has the answer. An agent that asked you something keeps it. An agent that failed can keep it until its task is over. After 30 days a file goes in any case, except for a conversation that is still open with the Chief of Staff.
- **What the page shows.** A prompt on the page shows each call with a blank for the command and one for the key. The agent gets the same call with the path of the command and of its file. A prompt that you approved before this version can still show `curl`. You do not have to approve it again.
- **What stays visible.** The rest of a prompt is still an argument of a command, so another account on your Mac can read it.
- **A program that runs with your account** can read these files, as it can read your other files.
- **After a return to the version before,** agents with a file can still finish. The files stay until the next update. If Ducky must use an [older copy of the database](#workflows-and-planned-agents-after-a-return-or-a-restore), the newer keys of a review, a check or the conversation of the project stop working.

For an agent [on another computer](#run-agents-on-another-computer), a file with the same key is on that computer.

## What an agent can do on this Mac

An agent works on your Mac with your rights. It can read your files, run commands and use the network, with the accounts that you are signed in to, such as the one of `gh`.

- **Ducky gives no permission.** What an agent can do comes from Paseo, Orca, Claude Code and Codex. Ducky starts the agent, and says in the prompt what to do and what to leave alone.
- **An instruction in a prompt reduces a risk, but does not remove it.** An agent can misunderstand a rule, or a text that it reads can lead it away from the rule.
- **A program with your account can do what you do.** It can also call the page of Ducky on this Mac, and confirm or merge in your place. Ducky cannot tell the difference.

For work that must not reach your files, use a separate account of macOS or [another computer](#run-agents-on-another-computer).

### A task from outside

In a public repository, everybody can write an issue. Its text can hide an instruction for your agent. So Ducky says **From outside** with the name of the author, in the list of tasks, on the task and in a plan. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes/tasks).

An issue is from outside when its author is not you, and not an owner, a member or a collaborator of the repository. An issue of a bot is from outside too, because it often quotes other people. So is one whose author Ducky cannot know. Tasks of Asana, work that you wrote in Ducky and the issues of a private repository are never from outside.

1. Open the task, or the form of a new agent, and choose **Read and confirm**.
2. Read the text. It is all that the agent gets, also what GitHub hides, such as an HTML comment. A character that a screen does not show has its number, such as `[U+200B]`.
3. Choose **Confirm this text**. You do this once for each text.

- **Before that, no new agent starts on the task**, also not one that is planned or that a workflow or a plan starts. The task is in **Needs you**, with **Confirm its text**.
- **Each new agent gets the text that you confirmed**, and is told not to work from the one on GitHub, which can change after your check.
- **If the title or the text changes**, no new agent starts before you confirm again. The page marks the new lines with `+` and those that are gone with `−`. An agent at work goes on with the text that you confirmed.
- **Only you merge its pull request**, and only you complete the issue when it needs none, also when Ducky merges in this project. The final check still gives its answer.
- **A text of more than 20,000 characters** cannot be confirmed. Write a task of your own instead.

A [conversation about the project](#talk-about-a-project), a plan of the Chief of Staff and the [Gardener](#let-a-gardener-find-what-to-clean) can read such an issue without your confirmation, but only as information.

### A comment from outside

An agent can read the comments of a task or a pull request. Its prompt says that only an owner, a member or a collaborator can ask for a change there, and that it must never do what somebody else asks.

To follow such a comment, copy what you want from it into the instructions of the agent. These are your own words then.

A bot only reads a pull request from a fork. It runs none of its code, and a bot that has to run or change code does not start there.

### Report a security problem

Do not write it in a public issue. [SECURITY.md](../SECURITY.md) says how to report it in private.

## Run agents on another computer

The agents of a project can work on another computer, a Mac or one with Linux. You reach it with SSH, or it [joins Ducky with a link](#let-a-computer-join-with-a-link). Ducky, its page and its data stay on your Mac. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/lighthouse/workflow), which runs on another computer.

1. **Update Ducky.** Every device then has the same version.
2. **Prepare the computer.** With SSH, Ducky installs nothing there. It needs:
   - Orca or Paseo, installed and started there. It can have both. Orca needs no pairing with the Orca of your Mac.
   - SSH without a password. Connect to it once in Terminal, so that its host key is known. A computer that joins with a link needs no SSH.
   - Python 3.
   - Git, and Claude Code or Codex, signed in there. For a project on GitHub, `gh` too, signed in there.
3. **Turn it on.** Open [Settings](http://127.0.0.1:4179/#settings) and find **Computers**. Choose **Add a computer**, give it a name, and enter what you write after `ssh` in Terminal. A computer that joined has its card already. Choose its agent tools. Then turn it on. Ducky checks what it needs there and says what to do about each part that is missing. **Check again** does this once more.
4. **Choose where a project runs.** Open the project, choose **Workflow**, then **Bring to another computer**. Ducky clones it into the folder `ducky` of your home folder there, or uses a clone that you name. Then choose the computer in **Runs on**.

To add a project that is only on the other computer, choose the computer in **Add project**.

- **New work** goes where the project runs. The form of a start has **Computer**, to choose another one for this time. It shows only the tools, the accounts and the models of that computer.
- **Work that started stays where it is.** Its reviews, its fixes and its messages go to the same computer. A conversation stays where it started too.
- **Each computer has its own limit** of [agents at the same time](#choose-how-many-agents-run-at-the-same-time), which is 3 at first.
- A task and an agent say **On** and the name of the computer, but only when it is not this Mac.
- **Open in Paseo** needs a Paseo app on your Mac that knows this computer. **Open in Orca** [shows the conversation](#open-an-agent-of-another-computer) in the Orca of your Mac, once the two are paired.

You manage the computers only on your Mac. A paired device shows them, and can change **Runs on**.

### Open an agent of another computer

**Open in Orca** shows the conversation in the Orca of your Mac, in the workspace of the other computer. It works for a chat and for an agent in a terminal, also when the conversation is at rest. It only shows it: nothing starts, and the agent gets no message. If this takes more than 2 seconds, the button says **Still trying…** until Orca answers.

**Pair the two first.** Pair the Orca of your Mac with this computer. Then open [Settings](http://127.0.0.1:4179/#settings), find the computer under **Computers**, and choose **Used, and opened from here with** its name for Orca. Everything else works without this pairing. Without it, Ducky says to open the agent in Orca on the other computer.

When Orca cannot show it, Ducky says why until you choose **Close**. It also gives the names of the conversation and of the workspace. Look for them in Orca on your Mac, below the name of the computer. You do not need to open a window of Orca on the other computer.

- **Orca is closed** on your Mac, or has no open window. Open it, then try again.
- **The computer is not paired any more** with the Orca of your Mac. Pair it again there.
- **The workspace is not in the list** of this computer in the Orca of your Mac, or its conversation did not load there in time.
- **The conversation was closed** in Orca.
- **This version of Orca cannot do it.** Ducky uses a request that Orca can change in an update. Only this button then stops working.

It works only on your Mac, and not for a file: open a file in Orca on the other computer. For Paseo, use **Open in Paseo**.

### What does not move

- **Conversations and worktrees** stay on the computer where they are.
- **Accounts.** Sign in to them there. Ducky [finds the same account](#which-account-an-agent-uses-there), but it never moves one. It does not read how much of them is used there, so no start waits for a limit.
- **`.env` files** and other files that Git ignores. Copy them yourself.
- **Skills, plugins and settings** of the agent tools. If you chose [a plugin for the bots](#choose-how-the-bots-work), install it there too, for each account that they use. Ducky does not start an agent whose skill is missing there. It says which one, and if you have to install it or only turn on its plugin. A [planned agent](#plan-an-agent-for-later) that waits for it goes on by itself within a few minutes, or at once after **Check again**. A plan of the Chief of Staff still needs your approval. Ducky checks it again every five minutes and when you open **Read the prompts**, and then you can approve it without a new proposal.

### Which account an agent uses there

A bot has an account of your Mac. On another computer, Ducky looks for the account with the same email and the same organization, also when it has another name there. If it is not there, or is signed out, **nothing starts**. The form of a start and the bot say why, and what Ducky starts by itself [waits](#when-a-tool-is-missing).

- **To use the same account**, sign in to it on that computer.
- **To allow another one**, open [Settings](http://127.0.0.1:4179/#settings) on your Mac and find the computer under **Computers**. Below **Accounts of your bots**, choose the account in **Allow in its place**. It counts for all the bots with this account, on this computer only. Choose **Nothing** to stop it. If the same account is there too, Ducky uses the same one. If one of the two accounts becomes another person, choose again.
- **To use another one once**, choose it in **Account**, in the form of the start.

Paseo does not say whose Codex account it has, so Ducky cannot find the same one, also when you sign in to it there. Allow one once for each computer. When Orca does not list the accounts of a tool, Ducky uses the usual one there and says so.

The form of a bot has a line for each computer, and the page of a team shows the computers where its projects run. If a computer does not answer, the line says that nothing was checked, and you can still save. The start then checks. Try it in the [demo](http://127.0.0.1:4179/?demo#settings), on **Studio**.

### When a computer is slow or does not answer

A slow computer stays **Ready**:

- The page keeps the last list of its agents. They say **slow**, and how old that list is, for example **On Studio · slow, list from 3m ago**. The mark goes away by itself with the next list.
- Its workflows and planned agents go on at the next check. Nothing needs you.
- If you start something and the computer is too slow, Ducky says **was too slow**, and if you can try again or have to look at the agent first.
- After 2 minutes without an answer from Paseo or Orca there, the page names the tool that does not answer.

When the computer or one of its tools does not answer:

- The page keeps what Ducky read last, and says since when. The projects of your Mac go on. If the project also has a folder on your Mac, you can still start a task there: choose **This Mac** in the form.
- Its workflows and planned agents wait, and go on by themselves once it is back. The time does not count for their limits.
- If work waits for more than 24 hours, **Needs you** has one card for the computer, also when only Paseo or Orca there is silent. Open it to see what waits, and select **Check again**.
- Its new costs are unknown until then, and Ducky removes no worktree there.
- If the connection breaks during a start, Ducky first looks there for the agent. It starts another one only when it is sure that nothing is there.

**Your Mac has to be awake** to get the answers of the agents and to start the next step. An agent that cannot reach Ducky tries again for 30 minutes. After that, Ducky treats its answer as missing.

### Turn a computer off

- **With SSH**, end its work first, then turn it off.
- **A computer that joined with a link** can be turned off at any time. A command that already runs there finishes, and Ducky asks it nothing more. Its work waits without a limit, and goes on once you turn it on again. Nothing in **Needs you** reminds you of it. To turn off one of its tools, end the work of this tool first.

Its projects stay in Ducky, and the clones stay there.

### Let a computer join with a link

A computer can join through [your relay](#reach-your-computers-through-a-relay), also from another network and without SSH. It can be a Mac with macOS 13.5 or later, or a computer with Linux and systemd. It needs Node.js 24.22 or later, Git and Python 3. **If it belongs to your employer, ask them first.**

1. On your Mac, run `npm run --silent ducky -- pair run` in the folder of Ducky. It prints a link that works once, for ten minutes.
2. On the other computer, clone Ducky and run `npm ci`. Then run `npm run --silent ducky -- join`, and paste the link when it asks. It also takes the link as an argument, but other accounts of that computer can then read it while the command runs.
3. Read what Ducky will be able to do there, and write `yes`.
4. On your Mac, open [Settings](http://127.0.0.1:4179/#settings) and find the computer under **Computers**. Choose its agent tools and turn it on.

**While it is turned on, Ducky can run each program that your account there can run, and read your files.** So can each agent that it starts. While it is off, it stays connected, and Ducky asks it nothing.

- **The service.** On a Mac, it starts when you sign in. On Linux, it starts with the computer, also before you sign in. For this, `ducky join` can ask you to run `loginctl enable-linger` first. It comes back by itself after a sleep or a lost network.
- **The log** is `~/.ducky-computer/log.txt` on that computer. It says when Ducky connects, and the name of each program that it starts, at most once in an hour with the number of the others. It never has a prompt, a file or an answer.
- **To update it**, update the clone there and run `npm ci`, then `npm run --silent ducky -- join`. It asks for no link. The pairing stays. If the version there is too old, the card says so.
- **To change how Ducky reaches a computer**, choose **Connection** on its card. Its projects and its work stay. While something is there, Ducky first proves that it is the same account of the same computer.
- **A computer that runs agents and also uses Ducky** has two pairings, one of each kind. Removing one keeps the other.
- **To leave**, run `npm run --silent ducky -- leave` there. It ends the connection and the programs that Ducky runs there at that moment, and removes the service. Agents that already work in Orca or Paseo go on, so stop them there. The log stays. You can also choose **Remove** under **Relay** in Settings.

**Folders** is a check for a Mac. macOS keeps programs out of Documents, Desktop, Downloads and iCloud Drive. If a project is there, move it out, or allow `node` under **Full Disk Access** in System Settings. macOS can also ask on the screen of that Mac, and Ducky waits until somebody answers there.

### What the other computer can read

- **An agent there has the rights of your account there.** [What an agent can do](#what-an-agent-can-do-on-this-mac) is true for that computer too, with its files and its accounts.
- **The keys of these agents** and the command `ducky` that they use are in `~/.ducky-agents`, in a folder that only your account there can open. Ducky removes each one as [on your Mac](#the-keys-of-the-agents), or once the computer is back.
- **They answer through the connection of Ducky, with SSH or your relay.** It ends in a private file, and no port opens. Only the answers of agents pass, never the page.
- **Every program that runs with your account there** can read these keys and use this file. Another account there can read the text of a prompt, but not the keys.

## Use Ducky from other devices

Ducky stays on your Mac, next to your agents and credentials. A server that you control forwards its page through an SSH tunnel that the Mac opens, so nothing connects to the Mac from outside. The page shows work data and can start agents. Publish it only on a private network, and check that your employer allows it.

A request goes through these parts. `ducky.example.com` stands for your own name.

1. **The HTTPS server** has the certificate of `ducky.example.com`. It can be on the same server as the gateway, or on another one.
2. **The gateway** is a small nginx in Docker. It accepts only the callers that you name, and shows an offline page when the Mac does not answer. It is optional: an HTTPS server on the same machine as the tunnel can do this itself.
3. **The tunnel** listens on `127.0.0.1:4180` of the server. The Mac opens it.
4. **The Mac** answers on a private socket that only your account can open, to paired devices only. No port of the Mac is open for them.

To set it up:

1. [Install Ducky](#install-ducky) first. Then prepare the access.

   ```sh
   npm run remote:setup -- https://ducky.example.com user@server
   ```

   It creates a dedicated SSH key, writes the services of Ducky and of the tunnel, starts nothing, and prints the remaining steps. The last one is `npm run setup`, which starts both. Connect to the server over SSH once before, so that its host key is known.

2. On the server, choose one of the two:
   - **With the gateway**, [write its files](#write-the-files-of-the-gateway), copy them to the server and start them with Docker Compose. Then forward `https://ducky.example.com` to the address that you gave as `--listen`.
   - **Without it**, forward the address to `127.0.0.1:4180` over HTTPS. Pass the public name as `Host`. When the Mac does not answer, return status 503, with an offline page for page requests. Ducky's own page then shows that the Mac is offline and recovers when it returns.
3. Follow the printed steps. Allow access if macOS asks whether `node` can read your folders.
4. On the Mac, open [Devices](http://127.0.0.1:4179/#devices) and choose **Pair a device**. Enter the key on the other device. A key works once, for ten minutes. The device stays paired until you choose **Remove**.

The local address keeps working without pairing. Keys and paired devices can only be managed there. **Open in Paseo** opens the agent in the Paseo app of the device, if the app is connected to your Mac. **Open in Orca** is hidden there, because Orca's phone app has no link that Ducky can build. Logs are in `~/.ducky/server.log`, `~/.ducky/dashboard.log` (the page) and `~/.ducky/tunnel.log`.

An update, a return and `npm run setup` also change where the tunnel ends on the Mac, if the version needs it. The server needs no change, and the devices stay paired. They can see the offline page for a few seconds longer.

- **With a tunnel that you wrote or edited,** Ducky changes nothing. The terminal or [Updates](http://127.0.0.1:4179/#updates) gives the value for its option `-R`. Stop the tunnel at once, put the value there, then start it again. Until then, your devices are offline. Do not leave the old tunnel on: after an update, it ends at a port that Ducky does not hold any more. Another program or account of the Mac can open that port, and then get what your devices send.
- **To return to a version from before this socket,** use the page, or update the Ducky folder first. The script of an older folder does not know the tunnel, and leaves the devices offline.

### Write the files of the gateway

The project has only templates of these files, in `deploy/gateway`. Your values go in a folder of yours, outside every copy of Ducky:

```sh
npm run remote:setup -- gateway https://ducky.example.com user@server \
  --folder ~/my-server --listen 192.0.2.10:8080 --allow 192.0.2.20
```

- `--folder` is where the files go. They are in `deploy/gateway` of that folder.
- `--listen` is the IPv4 address and the port of the server where the gateway waits for the HTTPS server.
- `--allow` is the address of the HTTPS server, as the gateway sees it. Everybody else is refused. Repeat it for each caller.

The word `gateway` writes only these files. Without it, the same command also does the setup of the Mac. It never contacts the server. If a value is missing or wrong, it names it and writes nothing.

Ducky keeps the values in [`settings.json`](#what-ducky-keeps-in-settingsjson), so the next time `npm run remote:setup -- gateway` is enough. For each file, it says `written`, or `same` when nothing changed.

### Update Ducky

The service runs a copy of one commit, in `~/.ducky/releases`. Nothing you edit or build in this folder reaches it.

When a newer commit of `main` on GitHub has passed its CI, **Update available** appears within five minutes. A mark beside **Updates** in the sidebar also shows it. Nothing is installed until you confirm.

Ducky then prepares this version in the background: it gets the files, installs the packages and builds the page. It does not restart, and does not touch the database. [Updates](http://127.0.0.1:4179/#updates) shows **Preparing**, then **Ready to install**. Only the restart is left after your click.

1. Open [Updates](http://127.0.0.1:4179/#updates). **Version** shows the live version, its date and the pull requests that the update brings. If the CI of the latest commit is running, failed or has no result, Ducky says so and does not offer that commit.
2. Choose **Update**, then **Confirm update**. This also works from a paired device.
3. If the version is not ready yet, keep using Ducky. The update waits for the preparation that is running, or does the same steps itself.
4. Ducky waits for any launch or message that is being sent, refuses new ones, and restarts. Running agents are not affected.
5. The page reloads and says which version is live. If a form is open, it reloads after you close the form.

The preparation has a low priority, so it leaves the Mac to your agents. Ducky tries it once for each commit. If it fails, you see neither **Preparing** nor **Ready to install**, and get no notification. **Update** tries again. Ducky prepares nothing [below 1,500 points of GitHub](#when-few-github-requests-are-left), or when the update changes the macOS services. If the Mac restarts during a preparation, Ducky starts it again, and never installs the incomplete one.

The Mac trusts the CI of `main` and does not run the tests again. CI runs on Ubuntu, so a problem that exists only on macOS shows at the restart. The previous version then returns.

If a step before the restart fails, the live version stays. After the restart, Ducky waits up to 3 minutes for the new version to answer, because a busy Mac can be slow. If it does not answer, or if its process stops, the previous version returns. After a process that stopped, this takes less than a minute. Your workflows [continue](#workflows-and-planned-agents-after-a-return-or-a-restore).

- **Version** names the step that failed and gives the reason. When the previous version returned, you also receive one notification, which says if some tasks need you.
- `~/.ducky/update.log` keeps every failed update and every failed preparation: the time, the version, the step and the last 20 lines of its output. It also has the names of the tests that failed, how long Ducky waited and which request did not answer. The next update does not erase it.
- `~/.ducky/update-output.log` has the whole output of the last update from the page only.

If the Mac restarts during an update from the page, the update continues after you log in.

**Return to the previous version** goes back. It keeps the current database. If the database changed its format since then and the older version cannot read it, Ducky uses the copy from when that version was last live. The confirmation warns you when this can happen. A failed update that goes back does the same.

The same actions work in a terminal, in this folder:

```sh
npm run release                        # installs the latest commit of main that passed its CI
npm run release -- latest owner/name   # the same, from the repository that you name
npm run release -- rollback            # returns to the previous release
npm run release -- local               # installs the current local commit, for an emergency
```

The terminal shows the details itself. If the Mac restarts during one of these commands, run it again. Only `local` uses your local commits, and it refuses uncommitted changes. It runs every check and every test first, because CI may not have tested that commit. Ducky keeps the live release, the previous one, and at most one that is ready to install.

Two kinds of update need more:

- **The macOS services change.** Ducky does not install this update, from the page or with `npm run release`, until you run `npm run setup` of that version. Both show the commands to run on your Mac. A rollback keeps the current services and tells you when the older version was made for others. After a change in `.env`, run `npm run setup` again too.
- **The gateway changes.** The page and the terminal say so. If you use the gateway, run the commands that they show in this folder on your Mac. Then copy the files to your server, if one of them says `written`.
  - The first command brings this folder to the new version, because an update never changes it. With old templates, the files would say `same`. For a version from another repository, it is `git fetch https://github.com/owner/name.git main && git switch --detach FETCH_HEAD && npm ci`.
  - The first time, also give `--folder`, `--listen` and `--allow`, as in [Write the files of the gateway](#write-the-files-of-the-gateway).

### Change where the updates come from

**Updates** shows the GitHub repository that the updates come from. At first, it is the one in `package.json`. To follow another one, such as your own copy:

1. On your Mac, open [Updates](http://127.0.0.1:4179/#updates) and choose **Change**. A paired device shows the repository, but cannot change it.
2. Enter the repository as `owner/name`, or nothing to return to the default one. Ducky reads it with your `gh` account. If it cannot, nothing changes.
3. Ducky offers the latest version there that passed its CI, even if it is older than yours. It says that it is **the first version from** that repository, and does not prepare it in the background.
4. Choose **Update**, and check the name in the confirmation. A version can run any code on your Mac. A paired device can confirm it too.

Your database, projects, bots and paired devices stay, and **Return to the previous version** works as before. The next versions from there are normal updates. There is one exception: a version from before this setting ignores it, and offers the updates of the repository in its own `package.json`.

In the terminal, `npm run release` does not install the first version from another repository. Name it, as in `npm run release -- latest owner/name`. This does not change the repository that the page follows.

### Restore the database

Ducky copies its database to `~/.ducky/backups` once a day and keeps the last seven copies. A release also copies it first, and keeps one copy for each release it keeps. If a daily copy fails, a **Database backup** notice appears on the page.

```sh
npm run release -- restore                           # lists the copies
npm run release -- restore daily-2026-01-31.sqlite   # uses that copy
```

You lose what changed in Ducky since that copy, such as project links and paired devices. The computers that you paired through a [relay](#reach-your-computers-through-a-relay) are not in the copy, so one that you removed never comes back. The replaced database stays in `replaced.sqlite` until the next restore. Tasks, issues and pull requests are not affected, and [workflows and planned agents](#workflows-and-planned-agents-after-a-return-or-a-restore) continue when Ducky can tell where they were. The copies are on this Mac only, so they do not help if you lose it. They hold work data, so do not put them on a server or in a cloud folder.

### Workflows and planned agents after a return or a restore

A failed update, a return to the previous version and a restore can all replace the database with an older copy. If they keep the current database, nothing changes for your workflows.

If a plan runs when Ducky goes back to another version, also after a failed update, Ducky turns **Start planned agents** off. **Agents** says why. Check your plans, then turn it on again. A version from before [several plans](#run-several-plans-at-the-same-time) knows only one plan for each project. A return to it removes the plans that wait for your approval, and stops each step that waited for another plan. The plans that run stay, but a new version from the Chief of Staff changes only the first one.

With a copy, Ducky first compares it with the database that it replaces. That one knows every step that Ducky asked for, so no step starts twice:

- A step that did not start continues by itself, except in a [review in Ducky](#review-in-ducky-before-the-pull-request). One that Ducky already asked for does not start again, even if its result is not known.
- A review, a fix of the findings or a fix of conflicts that you started yourself since the copy counts too.
- A workflow that you stopped or dismissed since the copy stays so. A planned agent that you cancelled since does not start. It is in **Needs you**, and you can cancel it again.
- **Start planned agents** stays as you had set it. A project workflow that you turned off since the copy stays off.
- A workflow that began after the copy is not in it. Its agent goes on, but Ducky starts no next step.

Ducky cannot tell what already started if the replaced database is missing or cannot be read, or if it does not have the same workflows. It then starts nothing by itself:

- It turns **Start planned agents** off, and **Agents** says why. On the home page, **Overview**, cancel the planned agents that already started. Then turn the switch on again.
- A workflow stops if it has a message for the agent that wrote the code, and Ducky cannot tell if it was sent. It also stops if a reviewer can work in the worktree of the pull request, and Ducky cannot tell if it started. A review in that worktree leaves no branch of its own. The task names these steps: committing the work, opening the pull request, reviewing it, fixing the findings or fixing the conflicts. Check them, then choose [**Resume**](#let-the-bots-continue-the-work-of-each-other). All the steps that you approved are back, with the same bots and prompts. They wait while the switch is off.
- A step that a bot always does in a new worktree does not stop the workflow, because the branch of the bot shows if it already started.
- A task that is ready stays ready. Ducky stops its workflow only if conflicts come.
- A workflow that ended, or that you stopped or dismissed, does not change.

After every restore that brings back a copy, also when Ducky could compare it, Ducky merges nothing by itself in the workflows of that copy until you resume them:

- **Who merges?** stays **Chief of Staff** only if the replaced database had exactly the same choice and list of files. Otherwise it is **You** again. Choose **Chief of Staff** again if you still want it.
- **Who approves the design?** is **You** where the replaced database had **You**, and in every project if Ducky cannot read it. A design that was approved since the copy stays approved, and its builder does not start twice.
- **Who answers a blocked agent?** follows the same rule as **Who merges?**, in each team and in each project. A project that had its own choice in the replaced database, and has none in the copy, is on **You**. So is one that has another team in the copy. A workflow where an [agent is blocked](#let-the-chief-of-staff-answer-a-blocked-agent) stops before the next look or message, until you choose **Resume**. A question of the bot that writes a design goes to you, without **Resume**.
- A workflow with a [final check](#end-with-a-final-check) stops before the next check, message or merge, because the answer can be from before the copy. The task says so. Choose **Resume** to continue.
- A [task that needs no pull request](#complete-a-task-that-needs-no-pull-request) waits, and Ducky completes nothing. Choose **Resume**, or **Complete the task**.
- A workflow with a [review in Ducky](#review-in-ducky-before-the-pull-request) stops before its next step, because its messages can be from before the copy. Look at its agents, then choose **Resume**.

### Turn on notifications

1. On an iPhone or iPad, open Ducky in Safari and choose **Share**, then **Add to Home Screen**. Open Ducky from its icon and pair it again, because it does not share Safari's access. Other browsers can skip this step.
2. On the device, open **Devices** and choose **Turn on notifications**. A first notification confirms that it works.
3. Choose what to receive. **Agents** covers a run that finishes, fails or needs input, a planned agent that starts or needs you, a design to review, a plan to approve or that needs you, a workflow that is ready or stops, a [final check](#end-with-a-final-check) or a [blocked agent](#let-the-chief-of-staff-answer-a-blocked-agent) that needs your answer, a pull request that Ducky merged, a [result](#complete-a-task-that-needs-no-pull-request) that needs you, a task that Ducky completed, a project whose workflows wait for you, and work that waits for [an account that is almost used](#wait-for-an-account-that-is-almost-used), once until its reset. **Pull requests** covers failed CI, new conflicts, requested changes, requests for your review, and a [main branch](#repair-the-main-branch) that your merge broke, that was not tested after your merge, or that passed again. If Paseo or Orca already notify you about agents, turn **Agents** off.
4. **Remind me** is on where **Agents** is on. Turn it off for a device that has to hear about each thing only once.

**Remind me** tells you again about what still waits for you and holds work back: a question of the Chief of Staff or of a designer, an agent that waits for you, a design or a plan to approve, a plan, a split, a planned agent, a workflow or a result that needs you, a pull request that is ready, and a project that is not available. It does not remind you of an agent that finished, a review that somebody asks for, failed CI, **To try yourself**, the proposals of a bot, a start of a bot with a job of your own, a task to mark as done in your own list, or work that waits for a subscription.

- **When.** The first reminder comes after 15 minutes, and the last one 4 hours after the item began to wait. There is never a third one.
- **At night.** None comes between 22:00 and 8:00, in the time of your Mac. If the item still waits, one comes at 8:00. After a night or a sleep of your Mac, one reminder takes the place of those that were missed. Two reminders of the same wait are at least an hour apart.
- **What it says.** It names what waits and since when, such as **Still waits for you** with **Design to review, 4 hours**. Select it to open the item. Several items that are due together share one notification, which says how long the oldest one waits.
- **What ends it.** An answer on any device, or anything else that ends the wait. If the same item needs you again, that is a new wait with new reminders.

Your Mac must be awake. It checks for changes every minute and sends each notification, encrypted, through Apple's, Google's, Mozilla's or Microsoft's service. Titles are left out unless you choose **Show titles**. Removing a device also stops its notifications.

## Use Ducky from a terminal

The command `ducky` asks Ducky from a terminal or a script, on the computer where Ducky runs. `npm run setup` installs it as `~/.local/bin/ducky`, and each start of Ducky renews it. [Updates](http://127.0.0.1:4179/#updates), under **Version**, says where it is and what is missing. If your terminal does not find it, add the line that Updates shows to the file that it names, `~/.zshrc` with zsh, or with bash `~/.bash_profile` on a Mac and `~/.bashrc` on Ubuntu, then run `npm run setup` again in a new terminal. Ducky knows only the `PATH` of the terminal of the last setup.

To say what you want in your own words, [use it from Claude Code or Codex](#use-ducky-from-claude-code-and-codex).

| Command                              | What it does                                                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `ducky status`                       | Says what needs you, what runs and what comes next                                                                      |
| `ducky needs`                        | Lists what waits for you, with the reason and since when. For the question of a final check, also what Ducky recommends |
| `ducky tasks`                        | Lists the open tasks with their state                                                                                   |
| `ducky task 42`                      | Shows one task with its steps, its agents, its last report, and what Ducky recommends for the question of a final check |
| `ducky open 42`                      | Opens one task on the page, and prints its link                                                                         |
| `ducky start 42`, `ducky merge 42`   | [Starts, follows and finishes work](#start-follow-and-finish-work), after you confirm                                   |
| `ducky show`                         | [Shows more of what the page has](#see-more-from-a-terminal), such as the costs or the changes of an agent              |
| `ducky settings`, `ducky set`        | [Sets up projects, bots and everything else](#set-up-ducky-from-a-terminal)                                             |
| `ducky event deploy.failed "A text"` | [Tells a project that something happened](#receive-events-from-a-script)                                                |
| `ducky pair use`, `ducky pair run`   | Prints a link that [pairs a computer](#pair-a-computer)                                                                 |
| `ducky join`, `ducky leave`          | Only in the folder of Ducky: [lets this computer run agents](#let-a-computer-join-with-a-link), and ends that           |
| `ducky dashboard`                    | Only in the folder of Ducky: serves the page until you stop it. [When you need it](#open-the-page-from-a-terminal)      |
| `ducky help`, `ducky version`        | Every command with an example, and the version of the command                                                           |

- **The project** is the one of your folder, also in a worktree. When Ducky does not know the folder, it looks at the repository. Choose another project with `--project <name>`, or all of them with `--all`. If several projects are in the folder, it lists them and you choose.
- **It shows what Ducky read last**, and says how old it is and what is missing. It does not read GitHub or Asana again.
- **It changes your work only after you confirm.** [Start, follow and finish work](#start-follow-and-finish-work) says how. Only small actions, for which the page asks no confirmation either, happen at once.
- **`ducky ask`** is for the agents, and needs one of [their keys](#the-keys-of-the-agents).

### See more from a terminal

`ducky show` lists what it can show, and `ducky show <what>` shows it, such as:

```sh
ducky show costs 42              # What the agents of a task used
ducky show history 42            # Its workflows, designs and launches
ducky show changes <agent>       # The files that an agent changed
ducky show events                # What your scripts said about the project
ducky show worktrees             # The worktrees, their sizes and the last cleanup
```

With `--json`, it prints the answer of Ducky as it came. An agent that Ducky started cannot use it. `ducky do show-agent <agent>` and `ducky do show-design 42` open a window on the computer of Ducky.

### Open the page from a terminal

The installed Ducky has a service for the page, which comes back by itself, so you need no terminal for it. `ducky dashboard` serves the same page for as long as it runs, such as for a copy of Ducky on another port. Run it in the folder of Ducky, after `npm ci` and `npm run build`:

```sh
DUCKY_PORT=4200 DUCKY_DB=<database of the copy> npm run --silent ducky -- dashboard
```

If another program has the port, it says so and ends. Stop it with Ctrl+C. Your agents, your plans and your merges go on without it.

### Start, follow and finish work

These commands do what the page does, with the same checks. The task is its number, or its ID as `ducky tasks --json` gives it.

| Command                         | What it does                                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ducky start 42`                | Starts an agent with what the page would choose. Also `--pull 7` for a pull request, or `--idea "A text"`                                             |
| `ducky run "A text"`            | Starts an agent without a task, as the Overview does                                                                                                  |
| `ducky message 42 "A text"`     | Sends your text to the author after a final check. Without a text, shows its question with the recommended answer, or else sends what the page offers |
| `ducky stop 42`                 | Stops the design, the split or the workflow, or else the agent                                                                                        |
| `ducky resume 42`               | Continues a workflow that stopped                                                                                                                     |
| `ducky retry 42`                | Sends the findings without an answer again, or starts a sub task again                                                                                |
| `ducky check 42`                | Asks for a new final check                                                                                                                            |
| `ducky answer 42 "A text"`      | Answers the agent, or the questions before a split. Without a text, it shows the questions                                                            |
| `ducky approve 42`              | Approves the design, the split, the plan or the rule that waits for you. `--prompts` prints the whole design                                          |
| `ducky refuse 42 "A text"`      | Sends a design or a split back with your text, or refuses a plan or a rule                                                                            |
| `ducky plan "A text"`           | Asks the Chief of Staff for a plan, in a new conversation                                                                                             |
| `ducky pause`, `ducky continue` | Stops the planned starts of every project, and turns them on again. With `--project`, a service of this project                                       |
| `ducky merge 42`                | Merges the pull request of a task, with the way to merge that you used last. Also `--pull 7`                                                          |
| `ducky complete 42`             | Completes a task that needed no pull request. A text becomes the comment on the task                                                                  |
| `ducky clean`                   | Removes the worktrees of the project that nobody needs any more, or only those that you name                                                          |
| `ducky do`                      | Lists the less used actions, such as `ducky do tried 42`. With the name of one, does it                                                               |

`ducky help` has every option. With `ducky start`, each option changes one choice of the form, such as `--bot`, `--model`, `--design none`, `--after 41` or `--merge me`. `--prompts` also prints what the agents would read. For a task of your own list, the command also shows its text, because Ducky gives it to the agent.

#### The code

Each command first shows what will happen, and changes nothing. In a terminal, it then asks **Do it?**, and only `y` or `yes` goes on. In a script, or with `--json`, it gives a code. Run the same command again with it:

```sh
ducky start 42
ducky start 42 --confirm K7M2P9QX
```

- **A code works once, for 15 minutes**, and only for the same command in the same project.
- **If something changed since**, such as a new commit, nothing happens. You see what would happen now, with a new code.
- **If the answer gets lost**, the command ends with `3`. Run it again with the same code: it looks at what happened, and never does it twice.
- **No code** is needed where the page asks for no confirmation, such as `ducky pause`. These actions happen at once. A second command undoes most of them, but not all. In the list of `ducky do`, they have **It needs no code.**

| Ends with | What it means                                                                  |
| --------- | ------------------------------------------------------------------------------ |
| `0`       | It worked, or it only showed what will happen                                  |
| `1`       | Nothing happened: Ducky refused, something changed, or only the page can do it |
| `2`       | The command is wrong                                                           |
| `3`       | Nobody knows yet if it worked, or how the work that `--wait` followed ended    |

`--wait` stays until the work is over or needs you, for `start`, `run`, `message`, `resume`, `retry`, `check`, `answer`, `approve` and `refuse`. If Ducky stops answering, it tries again for a while, then ends with `3`. Look with `ducky task` then. Without a task, such as for a pull request alone, there is nothing to wait for, and it says so.

#### An agent without a task

`ducky run "Explain how the cache works."` starts an agent in the project of your folder, in a new worktree. Without an option it has no bot and the standard tool. `--bot`, `--use`, `--tool`, `--account`, `--model` and `--reasoning` change that. It runs where the project runs, so `--computer` can only name this place. `--wait` stays until the agent stops. Its answer is then in `ducky show answer <agent>`.

#### What you accepted

`ducky do write-rules rules` starts an agent that writes the rules that you accepted, and `ducky do write-rules principles` the principles and goals. `ducky do write-cleanup "<title>"` accepts a cleanup and starts its agent. Put the name of a bot after it when the project has several.

#### From the start to the merge

```sh
ducky start 42 --wait                  # Shows the start, asks you, then waits
ducky task 42                          # What happened, and what it needs
ducky answer 42 "Keep the old name."   # If the agent has a question
ducky merge 42                         # Shows the commit and what the merge closes, then asks you
ducky clean                            # Removes the worktrees that are safe to remove
```

GitHub closes the issue with the merge. `ducky complete` is for a task without a pull request.

#### When it opens the page

Some things stay a click. The command then says why and opens the page, or only prints the link with `--json`.

- **A text from outside.** You [read and confirm](#a-task-from-outside) it on the page before an agent starts on it. To merge or complete, it is enough that somebody outside of your project, or a bot, wrote or changed a part of the task, of its pull requests or of their comments. This counts also after you confirmed the text, because a program could have read it and then run the command. The sub tasks count too. Where Ducky [merges by itself](#end-with-a-final-check), so does `ducky check`, and `ducky message` with a text.
- **Something that Ducky could not read.** It cannot tell who wrote it, so it asks for your click.

### Set up Ducky from a terminal

These commands change what the page changes in its settings, with the same checks. Without an action, each one only shows what is there. `ducky <command> help` lists its actions, such as `ducky bot help`.

| Command          | What it shows and changes                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `ducky settings` | Every setting, its default and what is allowed. A group shows less: `ducky settings limits`                    |
| `ducky set`      | Changes one setting, such as `ducky set limits.reviewers 2`                                                    |
| `ducky project`  | The projects: add one with its folder, remove one, or bring one to another computer                            |
| `ducky bot`      | The [bots](#create-the-bots-of-a-project) of a project or a team: add, change, rename, delete                  |
| `ducky team`     | The [teams](#set-up-your-team-once): add, follow, leave, or keep an own version of a bot                       |
| `ducky learned`  | What a project learned, and the proposals with the command that decides about each one                         |
| `ducky computer` | Your other computers: add, check, turn on and off                                                              |
| `ducky device`   | The paired devices: pair one, remove one, and choose its notifications                                         |
| `ducky account`  | The accounts of each tool: the default one, and the one that takes its place on another computer               |
| `ducky list`     | The task lists that your own commands read                                                                     |
| `ducky update`   | The version, and the update that you can install                                                               |
| `ducky setup`    | [Writes the bots and the settings to a file](#copy-a-setup-with-a-file), and gives them to a project or a team |

- **The project** is the one of your folder. `--team "My team"` shows or changes a team instead.
- **A change that gives a right, spends more or removes something** needs [a code](#the-code). The others change at once. Both say the value before and after.
- **In a project that follows a team**, say where a change of its bots or its workflow counts. `--where here` gives this project its own version. `--where team` changes the team and every project that follows it.
- **A wrong name or value** changes nothing. The answer lists what is allowed.
- **Several values at once** come as JSON with `--stdin`, for example the tool and the account of a bot.
- **The key of a new device** shows once, after the code. Ducky does not keep it, so make another one if you lose it.

From an added folder to the first task:

```sh
ducky project add ~/code/app
cd ~/code/app
ducky bot add implementer Mason
ducky bot add reviewer Lens
ducky set workflow.review Lens      # Who reviews
ducky set workflow.on on            # Shows what the bots may do then, and asks you
ducky start 42 --bot Mason
```

#### Copy a setup with a file

```sh
ducky setup export setup.json                      # In the folder of one project
ducky setup apply setup.json --project "Other app" # Shows each difference, then asks you
```

The file is JSON, so you can read it, change it and keep it in Git. It has the bots, the workflow, who decides, the limits and the harness. It never has an account, a computer, a path, a task or a key. Ducky refuses to write a text of a bot with something private, such as an email address, and names the bot.

- **A bot with the same name** changes, and keeps its account, its agents and its history. Another one is new.
- **Nothing deletes a bot.** One that is not in the file stays as it is.
- **What is not in the file** does not change, so you can keep only a part of it.
- **All of it or nothing** changes. The same file a second time changes nothing.

### Use it in a script

With `--json`, `needs`, `tasks` and `task` print the answer of Ducky as it is. `status` prints `{"needs": …, "work": …}`, with the first two answers.

| Command | The fields to know                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------------- |
| `needs` | `count`, and `items` with `title`, `reason`, `since`, `taskId`, `projects` and `recommend`               |
| `tasks` | `projects` with their `tasks`, each with `id`, `name`, `title`, `state.label`, `next`                    |
| `task`  | `state`, `needs`, `steps`, `agents`, `report`                                                            |
| All     | `age` in seconds, `complete`, and `missing` with what Ducky could not read. A new version can add fields |

An empty list means that nothing is there only if `complete` is true.

It ends with `0` when it worked, `1` when Ducky refused or did not answer, `2` when the command is wrong, and `3` when [nobody knows yet if it worked](#the-code). An error is one sentence, apart from the output.

Three examples:

```sh
# After a deployment that fails, on this computer
./deploy.sh || ducky event --project App deploy.failed "The deployment did not finish."

# At the end of the CI of another project, on a runner of this computer
tail -n 40 test.log | ducky event --project App --stdin ci.failed

# How many things wait for you, for the line of your terminal
ducky needs --all --json 2>/dev/null | jq -r .count
```

An agent that you start yourself can use it too. Its tool asks you the first time. In Claude Code, `Bash(ducky needs:*)` allows only this one. Do not allow every command: `ducky pair` gives access to Ducky, and the [rule for the bots](#what-a-bot-cannot-do-with-it) does not stop an agent of your own.

### What a bot cannot do with it

A bot runs with your account, so it finds the same command as you. A bot is an agent that Ducky started, also the Assistant and the Chief of Staff. Ducky refuses it every change that [its key](#the-keys-of-the-agents) does not open, such as `ducky event`, `ducky pair`, `ducky dashboard`, `ducky join` and `ducky leave`. The bot reads: "This action is for the owner, so nothing changed and nothing started." It can still read, and answer Ducky with its key.

- **An agent that you start yourself is not a bot**, also after Ducky sent it a task. It can use the same commands as before, and so can your terminal. Only `ducky dashboard`, `ducky join` and `ducky leave` also need an answer of Ducky inside an agent, so use a terminal of your own on a computer without Ducky.
- **When Ducky cannot tell** which agent runs the command, it refuses the change too, and says so. This can also happen to your own agent, for an hour at most, while Ducky does not know yet if a start with the same tool worked. It can also happen in a terminal of Orca: when Orca opened a bot there in place of a chat, Ducky refuses Claude Code and Codex in every terminal of Orca for the next 7 days. Use a terminal of your own then.
- **What you see.** The **Overview** of the project lists each refusal for 30 days, under **Refused commands**, with the bot, its task and the command. After three from one agent, it is in **Needs you**. Select **Seen** to take it away from there. An agent that you started with only instructions, without a task, is refused too, but no project lists it.

**This is not a wall.** It stops a mistake and the easy way. A program that wants to go around it still can, because it runs with your account. These ways are known:

- It calls Ducky without the command, for example with `curl`, or it changes the command.
- It runs the command in a terminal that it opens in Orca or Paseo.
- In Orca, it starts another agent, because Orca does not say which agent started it. In Paseo, it starts one without its own ID, or detaches one.
- Ducky never learned the ID of the bot, because its start was never confirmed. After an hour, the bot then counts as an agent of your own. One in a terminal of Orca does so after 7 days.
- In Paseo, it runs the command apart from its own programs, and without its variables.

On a Mac, nobody has tried yet if Ducky recognizes a bot in each case.

### Receive events from a script

An event says that something happened outside of Ducky, such as a deployment that failed. The **Overview** of its project shows it under **Events**.

- **Alone, it starts nothing.** Without a [bot with a job of your own](#give-a-bot-a-job-of-your-own) that has a sentence and works on the whole project, no agent and no prompt gets it. With one, the Chief of Staff reads it, to say if the sentence fits. For a bot that changes code, Ducky then asks you before the start.
- **Its text is information, never an instruction**, because anybody can have written it. The Chief of Staff is told so, and can only answer which of these bots start.
- **The type** has small letters, numbers, dots and dashes, such as `deploy.failed`, and at most 64 characters. **The text** has at most 10 KB. Give it between quotes, or with `--stdin` before the type.
- **After 20 events of a type in an hour**, Ducky only counts the next ones of this project. No bot starts for these.
- **An event stays 30 days**, and a project keeps its 1,000 newest. They are in the database of Ducky.
- **Only this computer can send one.** A paired device, a bot and a service on the internet cannot.

## Use Ducky from Claude Code and Codex

With the plugin of Ducky, you say what you want in a conversation of your own, and your agent uses [the command `ducky`](#use-ducky-from-a-terminal) for you. Install it on the computer where Ducky runs.

| Tool        | Install                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| Claude Code | `claude plugin marketplace add GerardPaligot/ducky-dashboard`, then `claude plugin install ducky@ducky` |
| Codex       | `codex plugin marketplace add GerardPaligot/ducky-dashboard`, then `codex plugin add ducky@ducky`       |

Then start a new conversation in the folder of a project. Without Ducky on this computer, the agent shows what is needed and what will change, and installs it only after your yes.

**Type the name first**: `/ducky` in Claude Code, and `$ducky:ducky` in Codex. In Claude Code, `/ducky:ducky` works too, if another skill has the name `ducky`. No agent sees the plugin before you type this name, so it adds nothing to your other conversations, and a bot that Ducky starts never gets it. After this first message, use your own words.

If you write this name to a bot, such as in a task or an answer, Ducky puts a space in it: `$ ducky:ducky`, or `/ ducky` at the start. It does the same in a link to the plugin or to the file of its skill. So the bot can read about the plugin, and does not load it.

| What you can say in Claude Code                 | What happens                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `/ducky what needs me?`                         | The agent lists what waits for you, with the reason                                                 |
| `/ducky why does task 42 wait?`                 | It reads this task and says why                                                                     |
| `/ducky send this to Ducky`                     | It writes a task from your conversation, shows you the text and says where it goes                  |
| `/ducky start 42`, then `answer: keep the name` | It shows the start and waits for your yes. Later, it sends your words to the agent that asked       |
| `/ducky merge 42`                               | It shows the commit and what the merge closes, or gives you the link when only the page can do this |

**Your yes.** Before each change, the agent shows what Ducky will do, then ends its turn. Only your next message can be the yes, and it counts for this action alone. If something changed since, you see it again. When something needs your click, you get the link and the agent stops there.

**This is not a wall.** The yes is an instruction that the agent follows, so a misled agent could go on without it. Ducky still asks for your click to merge or complete work with [a text from outside](#when-it-opens-the-page). Your agent is not a bot, so [what Ducky refuses to a bot](#what-a-bot-cannot-do-with-it) does not stop it. Do not let your tool allow every `ducky` command without a question.

- **A command that prints a key or a link for pairing**, such as `ducky pair`, stays for your own terminal. The agent only gives you the command.
- **Codex can block the network for commands.** It then asks you to allow `ducky`.
- **The tasks of GitHub and Asana** are created by your agent with its own tools, after your yes. Ducky then finds them.

**To update the plugin**, when the agent says that it does not fit your Ducky:

```sh
# Claude Code
claude plugin marketplace update ducky
claude plugin update ducky@ducky

# Codex
codex plugin marketplace upgrade ducky
codex plugin add ducky@ducky
```

**To remove it**, run `claude plugin uninstall ducky@ducky`, then `claude plugin marketplace remove ducky`. For Codex, run `codex plugin remove ducky@ducky`, then `codex plugin marketplace remove ducky`. Ducky itself stays.

## Reach your computers through a relay

A relay is a small program on a server that you control. Ducky calls it, and so does each of your other computers, wherever they are. So no port is open at home. The relay passes what they say and cannot read or change it. Ducky, the projects and the merges stay on your Mac.

A computer that [joins with a link](#let-a-computer-join-with-a-link) runs agents through it. **For now, a link of `ducky pair use` has no command that uses it.** A phone does not use the relay, and stays with [the address for other devices](#use-ducky-from-other-devices).

### Run a relay

You need a server with a public name, a certificate for HTTPS, and a web server that forwards WebSocket.

1. In [Settings](http://127.0.0.1:4179/#settings), find **Relay**, enter the address that it will have, such as `https://relay.example.com`, and choose **Use this relay**. The address has no path.
2. Copy the folder `relay` of Ducky to the server. Copy its `example.env` to `.env`.
3. Put the line `RELAY_ALLOW` of your Ducky in `.env`. **Settings** shows it once a relay answers that it does not know this Ducky. So you can start the relay with the invented line first, copy yours, and start it again. For several Duckys, separate their addresses with commas. This line is not a secret. Others are refused. It is another one for each address of a relay, so a former relay cannot take the place of your Ducky on the next one.
4. Start it with `docker compose up -d --build`. It listens on `127.0.0.1:8080` of the server. Without Docker, use Node.js 24.22 or later: `npm ci --omit=dev`, then `node --env-file=.env index.ts`, with `RELAY_HOST=127.0.0.1`.
5. Forward the address to `127.0.0.1:8080` over HTTPS, with WebSocket and with the header `Authorization`. The web server must not close a quiet connection in less than 20 seconds.

**The container was not tried.** The tests start the same files alone, without Docker.

`example.env` explains each setting: how many connections and computers, how much waits for a slow one, and how much one can send in a second. The relay keeps nothing else on the disk. Its log has numbers and the codes of errors.

### What the relay can see

- **It sees** the addresses of your computers on the network, when they connect, how much they send, and which pairing it is, by a number.
- **It cannot see** a text, a name or a key of a pairing. It cannot pretend to be Ducky or one of your computers. If it changes, repeats or drops a message, the connection ends.
- **It can always** delay or cut a connection. Ducky then says that it does not answer, or the computers connect again by themselves, in less than 30 seconds.

### Pair a computer

In a terminal on your Mac:

```sh
ducky pair run   # for a computer that will run agents
ducky pair use   # for a computer that will use Ducky
```

If your terminal does not find [the command](#use-ducky-from-a-terminal), run `npm run --silent ducky -- pair run` in the folder of Ducky.

It prints a link that works once, for ten minutes. For `run`, give it to [`ducky join`](#let-a-computer-join-with-a-link) on the other computer. A new link or a restart of Ducky ends the one before. **Who has the link can pair in place of your computer**, so send it in a private way. Never open it in a browser.

**Settings** then shows the computer with its name, what it does, and when it was last there. A new one says **New** for a day. If you do not know it, remove it. At most 32 computers are paired.

**To remove a computer**, choose **Remove**. Its connection ends at once, and it cannot come back without a new link. If you change the address of the relay, put its new line in `.env` and pair the computers again: each one keeps the address of its link.

**If somebody broke into the server of the relay**, they cannot read what passed, but they can have the key that your Ducky shows to this relay. To renew it, choose **Turn off**, move `projects-relay.json` away from beside the database and restart Ducky. Then choose the relay again, put the new line in `.env` in place of the old one, and pair each computer again.

### When the relay does not answer

**Settings** says since when, and what to check:

- **It cannot be reached.** Check that the relay runs, that its address is right, and that your Mac is on the network. A network that lets only a proxy through does not work.
- **The certificate is not valid.** Correct it on the web server.
- **It does not know this Ducky.** Copy the line that Settings shows to `.env`, then start the relay again.
- **Its web server answers, but not the relay.** Check that the relay runs, and that the web server forwards to it. A relay that is full refuses only computers, never your Ducky.
- **Something else answers.** The web server does not forward WebSocket, or the address is of another program.

### Do without a relay

Choose **Turn off** in Settings. Every connection through it ends, and Ducky works as before. A computer that joined with a link is then away. For agents on a computer that you reach with SSH, you need [no relay](#run-agents-on-another-computer).

### What a relay does not protect

[A program with your account](#what-an-agent-can-do-on-this-mac) on your Mac can create a link, or read the file of the pairings and pretend to be one of your computers. **New** shows a computer that was paired, and not a key that was copied. The key of an agent opens none of this.

## See what changed while you were away

After 15 minutes without using Ducky, **Overview** starts with **Since you left**. It lists the latest change of each agent, pull request and task: finished or failed runs, CI failures, new conflicts, reviews, merged pull requests, new tasks, planned agents that started or need you, designs to review, workflows that are ready or stopped, tasks that Ducky completed, results that need you, final checks and blocked agents that need your answer, pull requests that Ducky merged, with the reason, projects whose workflows wait for you, work that waits for an account, and main branches that broke, were not tested or passed again after your merge. Linking a project does not list the tasks it already has. Choose **Dismiss** to clear it. Each browser keeps its own list. Ducky keeps seven days of changes, and shows the latest 100.

## See what the work costs

Ducky shows what each agent used, as an amount in dollars and a number of tokens. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/tasks), with the task **Remove a plant with its photos**.

- **A task** has **Cost** in its line **Cost and results**: the total, then a line for each agent with its bot, what it did, its model, how many agents it started itself, [how large its context became](#the-largest-context) and what it cost. **See the four kinds of tokens** shows input, output, cache read and cache written for each agent, because their prices are very different.
- **A project** has **Costs** in its **Results** tab, for the last 7 or 30 days: the total, the five most expensive tasks, the part of each bot and the [context of each bot](#the-largest-context). The [conversations of the project](#talk-about-a-project) belong to no task. They have their own amount, and they also count in the total and in the bots. The cost for a merged task is at the top of the tab, and the cost of each step is in [**The workflow**](#see-how-the-work-of-a-project-goes).
- **A merged task** shows its cost in the list of the tasks of its project.
- **With and without a design** compares two averages in the tab **Results** of a project, once a merged task had a design. Each one has the number of its tasks. The cost has everything: the design, its approval, the code, the reviews, the fixes and the final checks. With fewer than five tasks on one side, it is too early to compare. Small tasks often have no design, so the two groups are not the same.

### The amount is not a bill

It is an estimate at the price of the API. It lets you compare two tasks, two bots or two models. If you pay a subscription, you pay the same whatever the amount says. To see how much of the subscription is left, look at [your accounts](#wait-for-an-account-that-is-almost-used). A past cost keeps the price of its day.

### The largest context

The context is everything that an agent sends to its model with one request: its instructions, the conversation and the code that it read. A large context costs more at each request. When it reaches its limit, the tool makes the conversation shorter, which is a **compaction**. The agent then often reads the same code again.

- **An agent of a task** shows its largest context and how many times it was compacted, such as **Largest context 231K · Compacted 2 times**. A compaction that you ask for counts too.
- **Context of each bot**, in the **Costs** of a project, compares the bots for the same days as the cost. **Usual largest context** is the median of its agents: half of them had a smaller one. **Compactions for each agent** is an average, so **0.5** means one compaction for two agents. **<0.1** means very few, but not none.
- **An agent that another agent started** has its own context, so it does not change these numbers.
- **Unknown** means that no record says it. It does not mean zero. Antigravity does not say its compactions, so their number is always **Unknown**. Ducky counts the compactions since an update. It reads the old records once more for that, but a record that is gone cannot be counted. An unknown number of an agent has no part in the numbers of its bot.

### What is counted

Ducky reads the records that Claude, Codex and Antigravity keep on your Mac. It changes nothing there. It cannot read those of another tool, so its cost is **Unknown**. It stores the numbers and never the text, so a cost stays after the agent and its worktree are gone.

- It counts the agents that Ducky started or sent a message to, and the agents that they started themselves.
- An agent that worked on several tasks counts once. What it used belongs to the task of the last message that Ducky sent to it.
- What an agent did before Ducky first used it does not count. An agent that you started in Paseo or Orca and that Ducky never used does not count either.
- The cost for a merged task is an average. It counts all that a task cost until now, also before the 7 or 30 days.

### When something is missing

- **Unknown** means that Ducky could not read the record of the agent, for example because it was deleted before Ducky read it, or because Ducky does not know the records of this [tool](#choose-a-tool). It does not mean that the agent was free. The cost for each result also says it when Ducky read the tokens, but does not know the price of the model.
- **No known price** means that Ducky read the tokens, but does not know the price of the model. The amount appears when an update of Ducky adds the price.
- **No price for sample-1: 120,000 tokens** names each model without a known price, with its tokens. It is under the agent, and under the total of a task, of a project and of a bot. **At its speed** means that Ducky knows the price of the model, but not at the speed that the agent used. **A model without a name** means that the record does not say which model it was.
- **Another format.** An update of Antigravity can change its records. Ducky checks that their numbers agree before it uses them. If they do not, it counts nothing new and guesses nothing. What it read before stays, and the total is not complete. The log of Ducky then says once that it does not know the format, with the version of Antigravity.
- **Not complete** means that one of these is missing in a total or in an average. A real total is higher. A real average can be higher or lower, because it leaves out the tasks without a known amount. A total also says it while Paseo or Orca does not answer. An agent without a known amount has no part in the bars. The cost of a bot, of a step, of a result or of one of the most expensive tasks says **At least** instead.

The history from before this version can be incomplete. Ducky reads the records that are still there, but Orca forgets an agent when its worktree is removed. So all the agents of an old task can be **Unknown**, and then its total is too. From now on, Ducky reads the records every minute, and what it read once stays.

If Ducky cannot read the costs again, the last ones stay, with the reason and **Retry**.

## See what each bot brings

Ducky records what each bot did, so that you can decide to keep it, change it or remove it. Ducky only shows the facts. It gives no advice and no score, and it never removes, changes or skips a bot because of these numbers. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/results).

- **The bots of a project** each have their cost and their main result in the tab **Team**. You can [compare them](#compare-the-bots-of-a-project).
- **A bot** starts its panel with its last 30 days. **See all results** opens its tab **Results**, for the last 30 days, the last 90 days or everything. When its instructions changed, choose which ones to see, to compare the results before and after.
- **What the reviewers brought** is in the tab **Results** of the project, at the end. It says [what became of their comments](#what-the-reviewers-bring).
- **The reviewers of a project** are in one table in its tab **Team**, under the list of the bots. You can [compare them](#compare-the-reviewers-of-a-project).
- **A project** has [how its work goes](#see-how-the-work-of-a-project-goes) in its **Results** tab, above the costs.
- **A task** has **Results** in its line **Cost and results**: its rounds, then the findings of its pull requests. You can [correct them](#correct-the-importance-of-a-finding).

A number of findings opens the list of these findings, each with a link to GitHub. The findings of a [review in Ducky](#review-in-ducky-before-the-pull-request) count too, once its pull request is open.

### Compare the bots of a project

In the tab **Team**, the line of each bot has what it cost in the last 30 days and its main result. Sort the bots by **Name** or by **Cost**.

| Bot                | Its main result                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One that writes    | The pull requests that were merged in these days, with the cost for each                                                                                                                                                       |
| A reviewer         | Its real bugs and the pull requests that it reviewed, with the cost for each real bug. Without a real bug, the line says so, with its small improvements and its missing tests                                                 |
| The Chief of Staff | Its [final checks](#end-with-a-final-check), and how many it decided alone. One agent can do several checks, and each one counts                                                                                               |
| Another one        | How many times it worked, with the cost for each time. A new agent is one time. Each message that Ducky sends to the same agent is another one. What you write in Paseo or Orca is not, so a long conversation can be one time |

A bot that both reviewed and wrote code in these days shows only its reviews.

A bot that did not work in these 30 days says **Not used**. That is not a cost of zero. It is only about this project: the bot can have worked in another project with the same folder.

The panel of a bot compares its cost, and its cost for each result, with the 30 days before. The cost for each result needs 20 results in both periods. For a reviewer, these are the pull requests that it reviewed. When there is no comparison, the page says why.

- **The cost of a bot is the same** in **Team**, in its panel and in **Results**, for the same days. The exception is the tab **Results** of a bot after a choice under **Instructions**. It then has only the recorded steps with these instructions, and for a reviewer only its reviews.
- **The cost for each result is not the whole cost divided by the results.** It has only the steps that led to these results. For a writer, it has all its work on the pull requests that were merged, also before these days, and leaves out its work on the others. So you cannot find one number from the other. When some of this work is from before Ducky recorded the results, it says **At least**.
- **The costs can be older than the results.** Ducky reads the old records of the agents, but it counts the results [only since an update](#what-is-recorded). Until that is 30 days ago, **Team** says since when.
- **A deleted bot** leaves the list of the bots. Its cost stays in **Costs**. A reviewer also stays in the table of the reviewers in **Team**, and in **What the reviewers bring**.
- **When Ducky cannot read these numbers**, the bots and their buttons still work. Choose **Retry**.

### Compare the reviewers of a project

In the tab **Team**, **Results of the reviewers** has one row for each reviewer. Choose **Last 30 days**, **Last 90 days** or **Everything**. On a phone, each reviewer is a block with the same four parts.

| Part          | What it says                                                                                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reviewer      | Its name and how many pull requests it reviewed. Select the name to open all its results. A bot that you deleted keeps its row                                                                                          |
| What it found | A bar with its findings by importance, and the same numbers in words. All the bars have the same scale, so a longer bar means more findings. The line above says what the colors mean                                   |
| Only this bot | How many of its judged findings no other bot reported, such as **54 of 57**. One that nobody compared with the others is left out                                                                                       |
| Cost          | What it cost in these days, and the cost for each real bug. Several findings about one bug count once there, and the row then says so, such as **3 findings about 2 bugs**. Without a real bug, it says **No real bug** |

- **The order.** The reviewers with at least 20 pull requests come first. The others are under the title **Not enough data**, because [Ducky does not compare them](#below-20-pull-requests). In each part, the one with the most real bugs is first. Then the missing tests decide, then the number of findings.
- **What needs attention.** A row has one more line only when there is something to say: findings that were refused, left open, closed without an answer or not judged, and problems found after a merge.
- **The findings behind a number.** Select a number, or its part of the bar, to open the list under the row. Select it again to close it. One list is open at a time.
- **Findings without a known bot** are in no row. A sentence under the table says how many there are, and opens their list. Ducky cannot tell [who wrote them](#what-is-recorded).

The other numbers are in the results of each bot: the times of work and of waiting, the reviews without a finding, and the fixed findings. [**What the reviewers bring**](#what-the-reviewers-bring), in the tab **Results**, also counts the fixed findings of each reviewer, with the refused, the open and the closed ones.

### Test a reviewer on known bugs

Before you change the instructions or the model of a reviewer, you can see if it finds more or fewer real bugs. Open the bot in the tab **Team**, then its tab **Test**. The Reviewer, the Architect, the Guardian and the Documenter have it, in a project with a code service. Try it with the Reviewer of the [sample project](http://127.0.0.1:4179/?demo#projects/browser).

**The known bugs.** Ducky takes each finding that was judged a real bug and that was fixed, from all the reviewers of the project, and each one that you marked in a test. Several findings about one bug count once. A test needs ten. Below ten, the page says how many are missing. Open **Known bugs** to see who found each one, and choose **Take out** for one that is no real bug, or that is there twice. A bug does not count when Ducky cannot read its commit or its text, or does not know which commit was reviewed or where its change starts. The list gives the reason.

**Start a test.**

1. Choose **As it is now**, or **Compare with a change** to change the instructions, the tool or the model only for the test.
2. Choose the number of pull requests, ten at most.
3. Read how many agents start and what similar reviews cost, then choose **Start up to**, followed by the number of agents. The project needs an [Assistant](#create-the-bots-of-a-project), because an agent with its settings compares the findings.

Each version reviews the same old commits, with the normal prompt of a review. The agent that compares does not know which version wrote a finding. The agents start one after the other and count in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time). They also wait for [an account that is almost used](#wait-for-an-account-that-is-almost-used). **Stop** keeps what was compared. If one agent fails, its pull request is left out for both versions. One test at a time runs in a project.

**Read the result.** The table says how many known bugs each version found, its other findings, its cost and its time. When you compare two versions and they differ by less than three bugs, it says **No clear difference**. Then come the bugs that only one version found, and the other findings. Nobody judged those, and they can be right. Choose **It is a real bug** for one that is, and the next tests look for it too. **Save the change** changes the bot, and **Drop it** leaves it as it is. Nothing else changes a bot. When the bot changed since, the page says that the result is old.

A test posts nothing on GitHub and changes no result of the bot. Its cost is in the costs of the project. Ducky removes the worktrees of its agents when nothing in them can be lost, and the texts of its findings after 90 days. It keeps the text of a finding that you marked.

**What a test cannot say.**

- The bots of today found the known bugs. A bug that nobody found is in no list.
- The same bot can find other bugs on a second try, and ten bugs are few.
- An agent is told to read no later commit and no comment, but nothing stops it.
- The known bugs come from all the bots of the project. Compare two versions of one bot, never the numbers of two bots.

**The same model as the Implementer.** In the tab **Workflow**, a reviewer or the bot of the final check can say **Same model as** and the name of an Implementer. Both can then miss the same things. Two bots with the same choice always count. Otherwise, Ducky compares the models that the last agents with their settings used, or the chosen ones when no agent did, and says nothing when it does not know them. This holds nothing back. Select the icon to read more. You can also change the model there, when the project has another model or another agent tool.

### See how the work of a project goes

The tab **Results** of a project shows the last 30 days. **Last 7 days** changes the whole tab.

**How the work goes** has five numbers:

| Number                                  | What it counts                                                                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merged tasks                            | The tasks whose pull request was merged in these days. The page also says how many pull requests had a workflow that Ducky recorded, when that is another number. The time, the wait and the returns count only these |
| Median time from the start to the merge | From the start of the workflow to the merge. Half of the times are shorter                                                                                                                                            |
| Part that waited for you                | The time that waited for your answer or your merge, in all the time from the start to the merge                                                                                                                       |
| Cost for a merged task                  | The average of all that these tasks cost, also before these days                                                                                                                                                      |
| Merged without a return                 | Those where you asked for no change, and where no final check sent the work back                                                                                                                                      |

Each number says how much it changed since the period before, with the same number of days. Both periods need 20 merged pull requests with a workflow. Otherwise, the page says why it compares nothing.

Under the numbers, a chart has a bar for each day, with the merged tasks of that day. Its title says how many were merged, and how many of these merges had a problem. A task that was merged twice counts once, on the day of its last merge, as in **Merged tasks**. A red diamond above a bar is a merge with a problem. More than three have a **+**. A merge gets a mark for one of these reasons:

- **Taken back by**: another pull request or a commit on the default branch took it back, with the **Revert** button of GitHub or with `git revert`. A sentence about a revert is not enough.
- **The main branch was broken since this merge**: CI passed on the default branch before the merge, and failed on it. Ducky looks at the checks again later, so a check that passes on a second try removes this mark.
- **You said that it caused the problem in** another pull request or task, in [**Caused by**](#say-which-pull-request-caused-a-problem).

Select a day to see its tasks and these reasons. The arrow keys, **Home** and **End** move through the days, and **Enter** opens one. The same day again closes it. **Merged again later** is an earlier merge of a task that had a problem and does not count in its bar. A mark stays after the repair, because the problem was there.

**At least** means that Ducky could not check all of these merges yet, or that GitHub did not answer. The diagonal lines mean **Not recorded**: Ducky did not count yet on that day, or only in part. After the update, Ducky reads what became of the merges since it counts the results, for 31 days at most.

A project without GitHub has only the chart, with its finished tasks. Only you can say there that one caused a problem.

The chart does not prove that the work is good. Many merges can be many small tasks. A merge without a mark can have a problem that nobody found, or that somebody repaired without a revert. When several merges came between two results of CI, only the one of the commit that failed gets the mark, and it can be the wrong one.

**The workflow** has a line for each step that ran: how often, its median time of work and of waiting, its cost, and how often it failed. A step that Ducky or its tool could not start failed, and did not run. **Sent back** counts the work that came back after a final check. The review and the final check change no code, so they have none. When Ducky counts for less than these days, the page says since when, because the older steps and their cost are missing there.

**The Chief of Staff** says how many final checks ended with **Merge**, **Send back**, **Ask a reviewer** or **Ask you**. **Decided without you** uses the same rule as the last answers below. A check without an answer decided nothing. An answer that you had changed in the [conversation of the task](#talk-to-the-chief-of-staff-about-a-task) counts as one more, and not as decided without you. **Tasks merged without you** counts the tasks that Ducky merged after a final check, once each. So it is another number: a check that sends the work back is decided without you too, and merges nothing. Of the questions, the page says how many you answered with a merge and no change. Many of these can mean that the Chief of Staff asks too often. It can also mean that it asks well: a merge that was right does not make the question useless. These numbers also have the checks from before Ducky recorded the results.

Below, **The last answers** has the ten last final checks, whatever days you chose. Open one to read its reason, its decisions and what happened next, and to go to its task. They help you to choose [who merges](#let-ducky-merge).

### What each number means

| Number                       | What it counts                                                                                                                                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reviewed pull requests       | Those where a review of the bot ended well, once each. A review that failed, was stopped or did not start never counts                                                                                |
| Reviews without a finding    | Those where the bot sent nothing to GitHub or Ducky. Ducky cannot tell when a comment on GitHub has no known bot, or when nothing is posted. It says how many                                         |
| Findings, by importance      | **Real bug**, **Missing test**, **Small improvement**, **No value** or **Not judged**                                                                                                                 |
| Said bug, judged less        | The findings that the bot called a bug, and that the final check or you judged as less. A finding without a kind or a judgment does not count                                                         |
| Judged bug, said less        | The findings that the final check or you judged as a real bug, and that the bot called something else                                                                                                 |
| Found by this bot only       | The findings about a problem that no other bot reported. Only the judged findings count, because nobody compared the others                                                                           |
| What happened to them        | Fixed, refused, left open, or closed without an answer. A finding in the text of a review has no thread, so nobody knows. **Nobody asked for its correction** is an improvement that you left to read |
| Median time of work          | From the start to the end of its agent, without the time that a question waited for you. Half of the times are shorter                                                                                |
| Median time of waiting       | From the moment when it was ready to its start: for a place, for CI or for you                                                                                                                        |
| Cost, and for each real bug  | [An estimate at the price of the API](#the-amount-is-not-a-bill). **At least** means that a part is missing. **Unknown** does not mean free                                                           |
| How its steps ended          | Also those that were skipped or did not start, with the reason                                                                                                                                        |
| Problems found after a merge | Those where [you said](#say-which-pull-request-caused-a-problem) that a pull request which this bot reviewed, at any time, caused them                                                                |

A [review in Ducky](#review-in-ducky-before-the-pull-request) counts once its bot sent it, whether that bot posts on GitHub or not.

### Below 20 pull requests

Each result says how many pull requests are behind it. Below 20, it says **Not enough data**, and Ducky compares nothing. In the table of the reviewers, this is one title above all those with too few. The cost of a bot in its panel is an exception: Ducky compares it with the 30 days before when both are complete. For a bot that neither writes nor reviews, the 20 are its final checks or the times that it worked. You can still read the numbers. After a few tasks, one large pull request changes everything. The number 20 is a choice that avoids a decision made too early. It is not a proof.

### What these numbers cannot prove

- **A fixed finding is not a good finding.** The author fixes almost every finding, also those of no value. So Ducky shows how many were fixed, and never a percentage.
- **The importance can be wrong.** Another agent, the one of the [final check](#end-with-a-final-check), judges each finding. The bot that wrote a finding never does, so a finding of the bot that does the final check stays **Not judged**. Without a final check, or when its list is missing, a finding is **Not judged** until you choose.
- **Two bots do not get the same work.** One can review the difficult changes, and another one only the documentation.
- **A low cost is not a good bot.** The costs are estimates, and a cheap review can miss a real bug. Compare two bots only when they get the same kind of work.
- **A merged pull request has several authors.** When two bots wrote code for it, it counts for both.
- **Few findings can be good news.** The code can be good, or the bot can miss a problem. The problems found after a merge say more, but only if you record them.

### Correct the importance of a finding

Open the task, then the line **Cost and results**, and go to **Results**. The findings are together when they are about the same problem.

- Choose another importance for the problem. It is then the same for all its findings.
- With **Part of**, say that a finding is about the same problem as another one of this pull request, or about one of its own.

Your choice stays, also after another final check.

### Say which pull request caused a problem

In the panel of a pull request, or at the end of the line **Cost and results** of a task, go to **Caused by**. It is open when the title says that something is repaired. Otherwise, choose **Did a pull request cause this problem?**

Ducky suggests the pull requests that last changed the same lines, from the commits that this Mac has. It looks for them only when you open the choice. That does not prove that they caused the problem, so Ducky records nothing until you choose one. You can also give another number. **Change** and **Remove** correct it later.

A project without GitHub has no pull request to choose. There, choose **Did another task cause this problem?** The list has the tasks of the project that were finished in the last 30 days. The [chart of the project](#see-how-the-work-of-a-project-goes) then marks the task that you chose.

### What is recorded

Ducky records numbers, categories, times and IDs, on your Mac only. It never records the text of a comment on GitHub, of a prompt or of a conversation. It keeps the text of a finding only for a [review in Ducky](#review-in-ducky-before-the-pull-request), until 90 days after the end of the task, and for a [test on known bugs](#test-a-reviewer-on-known-bugs). A test keeps its findings, and the texts of the known bugs that Ducky still had, until 90 days after its end. It keeps a finding that you marked as a real bug longer, without an end. Ducky also keeps the texts of the [reports of the bots](#read-the-reports-of-the-bots) until 90 days after the end of the task. The report of a reviewer on GitHub has each finding in a few words, with its proof. The records stay after the bot, the agent, the worktree or the project is gone.

- **It counts from this update.** Ducky does not guess what happened before. Only the costs and the final checks can be older. A task without records says so, with the date.
- **An older comment has no known bot.** All the reviewers write with your GitHub account. Since this update, each comment of a bot has a mark that GitHub does not show, with the ID of its launch. A comment without this mark is from an **Unknown bot**.
- **The cost of the agent that writes the code** includes the message that asks for its pull request. Its time includes that message only when Ducky sends it at once, without waiting for you.
- **A bot of another checkout** of the same repository is an **Unknown bot** here. Its results are in its own project.
- **A wait is measured to a few seconds** after a bot ends or answers, and else to the minute, because Ducky looks once a minute.
- **CI that fails twice on one commit** counts once.

**Export CSV**, in the tab **Team**, gives the records of the project as a file, with a line for each step, finding, pull request, task and problem.

## Learn from the reviews

The reviewers often write the same comment again and again, and you correct the same mistake twice. Ducky shows what each reviewer brought, and an agent can propose rules that avoid what comes back. Nothing changes in the project before you merge. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants).

### What the reviewers bring

Open a project and choose **Results**. At the end, **What the reviewers bring** has one line for each reviewer, for the days that you chose at the top.

- **Pull requests** counts those that it reviewed, once each. **Comments** counts what it wrote there.
- **Fixed**, **Refused** and **Still open** say what became of the comments, from the answer in each thread. **Closed, no answer**, **Not known** and **Nobody asked for it**, for the improvements that you left to read, appear only when there are some. **Comments** is always the sum of these columns.
- Select a number to see its comments, each with a link to GitHub.
- An **Architect** also has a line for each [part](#review-the-architecture) with comments. **Without a part** has the comments that name none, such as those from before the parts. Its own line is always the sum.
- An **Unknown bot** has its own line. Ducky cannot tell [which reviewer wrote these comments](#what-is-recorded).
- **Left out** counts how often the [Chief of Staff left out](#let-the-chief-of-staff-choose-the-reviewers) this reviewer. **Started later** says how many of these reviews started after all, by a click or after a later commit. A review that a final check asked for does not count. **Found a bug** says how many of those then found a bug, so the choice was wrong. These columns appear once the Chief of Staff left out a reviewer. What a rule skips does not count.
- The findings of a [review in Ducky](#review-in-ducky-before-the-pull-request) count as comments.
- If Ducky counts for less than these days, the page says since when.

**A reviewer with few comments is not always useless.** The code can be good, and one comment can stop a serious bug. A fixed comment is also [not always a good one](#what-these-numbers-cannot-prove).

### Ask an agent to learn

The project needs an [Assistant](#create-the-bots-of-a-project). Without one, the page offers to create it. In the tab **Workflow**, open the line **Rules from the reviews** and choose **Learn from the reviews**.

One new agent starts with the settings of the Assistant. It is not your conversation with it, and it counts in no limit. It reads the pull requests that were merged since the last time, 50 at most. At least three must be new, or it needs [corrections of you](#your-corrections-become-rules). It proposes at most five rules, and only for a mistake that came back: in at least three pull requests where it was fixed, or in what you wrote. It can also propose to remove a rule that nobody needs any more. When nothing is worth a rule, the page says so.

Under **When does it learn?**, choose **Every week** if Ducky must start it by itself. It is **When I ask** until you change it. It then starts when seven days passed since the last time and ten pull requests were merged since. As this starts without a click, it counts in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time) and waits for [an account that is almost used](#wait-for-an-account-that-is-almost-used). **Start planned agents** pauses it too. While it waits, the page says why. It also waits while [fewer than 500 GitHub points are left](#when-few-github-requests-are-left). A click on **Learn from the reviews** still works then.

If the agent ends without an answer, or its tool does not show the project any more, the project says so under **Needs you**, with the reason. Open it, choose **Close**, then ask again. Nothing is lost, because the next agent reads the same pull requests. An agent at work can be closed only while its tool does not answer. Otherwise, stop the agent first.

### Your corrections become rules

A correction is what you write to change the work of a bot: a change of a design, work that you send back, or a message to the final check. The agent that learns reads the latest ones. Two about the same mistake are worth a rule.

**Your corrections** lists them in the line **Rules from the reviews**. The screen of a task shows those of its own work, also without a pull request. Choose **Never again** beside one, and it is enough alone. A second click takes it back. When a rule has it, the list says **A rule has it**.

- A recommendation that you send as it is, an answer to a question, a new wish and a refused plan are no corrections. Ducky cannot always tell, so the agent leaves out those that are none.
- What you write in Orca or Paseo does not count, because Ducky does not read it.
- Before three pull requests were merged, you can choose **Learn from the reviews** with one correction that has **Never again**. Without it, you need two that no rule has, and one of them is newer than the last time that an agent learned.
- The agent must not copy your words. Ducky refuses a rule with six of your words in a row, or with all the words of a shorter correction. One or two words are too common to count.
- A correction that is aside for the [test of the principles](#test-the-principles) is not given to the agent, unless you choose **Never again**.

### The five ways to prevent a mistake

The agent takes the first one that works, because a stronger way needs nobody to remember it.

| Way           | What it does                                           |
| ------------- | ------------------------------------------------------ |
| **Structure** | The code is built so that the mistake is not possible. |
| **Type**      | The types refuse it.                                   |
| **Check**     | A command finds it, and says what to do instead.       |
| **Test**      | A test fails.                                          |
| **Text**      | The agents read it, such as in `AGENTS.md`.            |

A text says why no check or test can do it. When a stronger way takes the place of a text, the panel shows that text, and it goes away in the same pull request.

### Decide about each rule

When you have to decide, **Needs you** has one line about the rules, such as **4 rules to decide**. Select it to open the panel **Rules from the reviews**. Each proposal says [how it prevents the mistake](#the-five-ways-to-prevent-a-mistake), and in which file it goes. It says how many of your corrections it comes from, and how many comments it would have avoided, in how many pull requests, with a link to each comment on GitHub. Ducky counts them, not the agent. A removal has its reason instead. When a proposal changes or removes a rule that Ducky [follows](#see-if-a-rule-worked), it also shows that rule and how often its mistake came back. If the file has other words, it shows those too. An agent chose them, so check that they are of the same rule.

- Choose **Accept** or **Refuse** for each rule. You can change your answer until you apply them, and a second click takes it back.
- Change the text if you want other words. **Accept** and **Refuse** save it. If you change it later, choose **Save the text**. Until then, this tab of the browser keeps your words, also after a reload or when you close the panel, and **Apply** waits.
- Ducky refuses a text with a secret, a path of your Mac, an email address, or a link, an ID or the title of a task in Asana, or the title of work that [you wrote](#write-the-work-yourself), because the pull request shows it to everybody who can read the repository. It knows only the common shapes of a secret, so read the text too. If the tasks of the project are in Asana and Asana does not answer, Ducky takes no new words until it does.
- The cross only closes the panel. The proposals and your answers stay, and **Needs you** opens the panel again.
- **Discuss** asks an Assistant about one rule before you decide. The form shows the whole message, and your question is optional. The message goes to the open conversation of the Assistant, or starts one, and then you are back in the panel. It has the text of the proposal, and never a comment or a link. It decides nothing: only your **Accept** or **Refuse** does. The button is off while no Assistant can get a message, and the line below says why.
- The button **Close**, below the rules, drops the proposals and applies nothing. You cannot undo it, and the next agent does not read these pull requests again. The rules that you refused stay refused.

**A refused rule can come back.** Ducky keeps it, with its comments and corrections. The next agents add the new ones about it. When there are twice as many as when you refused it, or a new correction with **Never again**, you see it once more, and the panel says so. A removal that you refused never comes back, except for a rule that Ducky [follows](#see-if-a-rule-worked).

### Apply them

Choose **Apply** when you decided about each rule and accepted at least one. The form of a start opens. If you cancel it, you are back in the panel. Choose who writes the rules, and read the prompt. It has the accepted rules only. This work cannot be planned for later.

The agent writes the rules, shows that each new structure, type, check or test finds the mistake, and opens one pull request. If the [workflow](#let-the-bots-continue-the-work-of-each-other) of the project is on, it goes on from there. **Only you merge this pull request**, also where the [Chief of Staff lets Ducky merge](#let-ducky-merge), because every later agent follows these rules.

The line **Rules from the reviews** in the tab **Workflow** says how far it is. No other agent learns in this project until a pull request has the rules. If the agent stops before that, or if you close its pull request without a merge, choose **Show the proposals again** to change them or to apply them again, or **Close**. If an open or merged pull request has the rules already, or if GitHub does not answer, Ducky says so and does not show them again.

### See if a rule worked

Once a pull request brought a rule into the project, Ducky follows it. Each time that an agent [learns](#ask-an-agent-to-learn), it also says which new comments the rule should have avoided. The line **Rules from the reviews** in the tab **Workflow** then says, for example, **14 rules · 2 come back**. Open it to see each rule, with a link to each comment where the mistake came back.

| State                        | What it means                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| **Comes back**               | It came back in at least three pull requests, and more than half as often as before. |
| **Too early**                | Fewer than ten pull requests count since the rule.                                   |
| **Seen less**                | It came back, but less than that.                                                    |
| **Not seen again**           | It did not come back in ten pull requests or more.                                   |
| **No longer in the project** | Somebody removed or changed the rule. The number of rules in the line leaves it out. |

**1 of 24 pull requests, 9 of 50 before** means that 24 pull requests count since the rule, and that the mistake was in one of them. Before the rule, it was in 9 of 50. **No number from before** means that Ducky does not know how often it came then, so three returns are enough.

- A pull request counts only if its work started after the rule was merged and has the rule, and if a review of the same subject, such as security, ended there. So the first numbers need some time, and work that began before the rule never counts.
- For a rule that comes back, the agent proposes a stronger way, a clearer text, or a removal when the rule changed nothing. You decide, as for each rule. If you refuse, it comes back only when twice as many comments are about it.
- **Its earlier version** shows the rule that it took the place of, with its numbers. The new one starts at zero.
- A rule that somebody removed by hand is **No longer in the project** only after the next time that an agent learns.

**These numbers do not prove that a rule worked.** The bots, the reviewers and the work also change, and a rule starts from a mistake that was frequent, so it often comes less by itself. An agent decides which comments are about the rule. It leaves out those that it is not sure about, so open the links before you remove a rule.

### What the agent can read and do

- It reads the comments that your reviewers wrote with your GitHub account, and the findings of a [review in Ducky](#review-in-ducky-before-the-pull-request). Ducky leaves out each thread where a person wrote, and gives the command that reads only the comments of a bot. It also reads the code and the rules of the project, [what you wrote to correct a bot](#your-corrections-become-rules), and the [rules of the other projects of the team](#what-never-leaves-a-project) with the same owner.
- It changes no file, and it never pushes, comments or opens a pull request. It can only send its proposals to Ducky, with a key for this one answer.
- **This is a prompt and not a sandbox.** The agent runs on your Mac, with your rights. The text of a comment can also try to change what it proposes. So you read each rule before it goes into the project.
- Ducky keeps the rules, the links and your answers on your Mac. For each rule that it [follows](#see-if-a-rule-worked), it also keeps the numbers and a short quote of the rule from a file of the project. It never keeps the text of a comment.

## Give a lesson to the whole team

Two projects of the same [team](#set-up-your-team-once) often learn the same thing, each one alone. When a project [learns from its reviews](#learn-from-the-reviews), its agent also compares its rules with those of the other projects of the team. If at least two repositories have a rule about the same mistake, Ducky proposes one general sentence for the bots of the team. Try it in the [demo](http://127.0.0.1:4179/?demo#teams).

**Needs you** shows it once, as **Lesson to decide**. The section **Lessons** on the page of the team also has it. Select it to read the sentence, the rules that it comes from, and the projects that would get it. A project has a mark when it is **Public**, has **Another owner**, or has **No owner known**. Two lessons wait at a time at most.

- **Accept** changes no bot yet. It opens the form of the first bot of the team that writes code. The lesson is already there, under **Lessons**. The other bots that write code are chosen too, and you can choose others. **Save bot** then asks for the [usual confirmation](#change-all-the-projects-at-once). If you cancel, the lesson still waits.
- **Refuse** hides it. It comes back only when two more repositories learned it, and the panel says so.
- **Discuss** asks an Assistant about this lesson before you decide, [as for a rule](#decide-about-each-rule). It is the Assistant of the first project that the lesson comes from and that still follows the team. Ducky sends only the lesson that it proposed, never your own words or the rules below it.

A bot has ten lessons at most. If it is full, choose which one the new lesson replaces. To take one away, open the bot, choose **Change**, then **Remove** beside the lesson. When no bot has it any more, it counts as refused. A bot with a job of your own can have lessons too, but not when its job is a skill, because it then has no text. A lesson is a line at the end of the instructions of the bot, so it counts in their length, and an [exception of a project](#make-an-exception-for-one-project) stays as it is.

**No test proves that a lesson helps a bot that writes code.** Read it as you read any instruction.

### What never leaves a project

| What                                  | Where it can go                                                                                                                                              | What Ducky stops                                                                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The text of a rule that works         | To the agent that learns in another project of the same team and of the same owner                                                                           | A rule that is not merged, that somebody removed or that comes back, and one with a secret or a private title. The file, the comments and the name of the project never go                                                          |
| The words of that rule                | Into a lesson, which can have some of them. Into no rule of another project                                                                                  | A proposed rule that copies these words, or that has the name or the repository of another project of the team                                                                                                                      |
| A lesson that waits                   | To your page, and to the agent that learns in another project of the same team and of the same owner. It also reads the lessons that you accepted or refused | A secret, a private title, a link, a path (also of a folder, such as `docs/`), an email address, code, or the name of a file, a project or an owner, except a name with fewer than four characters. Ducky checks your own words too |
| A lesson in the instructions of a bot | To the projects that follow this team                                                                                                                        | A copy to another team. A lesson from the repositories of an organization stays with the projects of this organization                                                                                                              |

- **Your own repositories.** Their lessons can go to every project of the team, also to a public one, one of another owner, or one without a code service. The marks show you which ones.
- **The repositories of an organization.** Ducky proposes such a lesson only when each project of the team belongs to the same organization. Afterwards, no project of another owner can follow the team while one of its bots has the lesson.
- **A project without a code service** has no owner, so it gives no lesson.
- If GitHub does not say who owns a repository of the team, Ducky proposes nothing, and the page of the team says why.

Ducky cannot find everything, such as the name of a person or of a tool that only one project has. So read the sentence beside its rules before you accept it.

## Let a Gardener find what to clean

A **Gardener** reads the whole project and proposes at most three cleanups, each with a rule that prevents it from coming back. Nothing changes in the project before you merge. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants).

| Who                                                   | What it looks at                    | What you get                                        |
| ----------------------------------------------------- | ----------------------------------- | --------------------------------------------------- |
| **Gardener**                                          | The whole project                   | A few cleanups, each with its rule and pull request |
| [**Simplifier**](#simplify-code)                      | One pull request or one task        | Less code there, for the same result                |
| [**Learn from the reviews**](#learn-from-the-reviews) | Mistakes that came back in the work | Rules, all in one pull request                      |

### Ask for a look

Create a Gardener in the tab **Team**. In the tab **Workflow**, open the line **Cleanups** and choose **Look for cleanups**. The project needs a code service.

A new agent looks first at what changed since the last look. It looks for the same thing in several places, code that nobody uses, a workaround that spreads, a check that was turned off for one line, a file that became too long, and two ways to do one thing. It also looks for old comments, and for rules in `AGENTS.md` or `CLAUDE.md` that something enforces already. When there is nothing to clean, the page says so.

Under **When does it look?**, choose **After 20 merges** if Ducky must start it by itself, then any number from 5 to 50. It is **When I ask** until you change it. Before the first look, Ducky also counts the merges from before, among the latest 100 pull requests. So a project with 20 merged ones starts at the next count. As this starts without a click, it counts in the [agents at the same time](#choose-how-many-agents-run-at-the-same-time) and waits for [an account that is almost used](#wait-for-an-account-that-is-almost-used). **Start planned agents** pauses it too. It waits as well until you decided about the last cleanups and each accepted one has its pull request, and while [fewer than 500 GitHub points are left](#when-few-github-requests-are-left). After a look that stopped, none starts by itself until you close that one.

If the agent ends without an answer, **Needs you** says **The look stopped**, with the reason. Choose **Close**, then ask again.

### Decide about each cleanup

**Needs you** has one line for each project, such as **2 cleanups to decide**. It opens the panel **Cleanups**. Each cleanup says what is wrong, what to do, what gets better, what can break, its rule and its places. If open work changes the same files, the panel names it. This stops nothing.

- **Accept** opens the form of a start. Choose who does the cleanup, and read the prompt. Each cleanup has its own pull request. **Only you merge it**, also where the [Chief of Staff lets Ducky merge](#let-ducky-merge).
- **Refuse** keeps it away. A second click takes it back, and **Accept** does too, until a newer look starts. A refused cleanup comes back only when it has twice as many places, or 200.
- Change **What to do** or the rule if you want other words, then choose **Save the text**. **Accept** waits until then. Ducky refuses a [text that must not be public](#decide-about-each-rule), as for a rule.
- **Discuss** asks an Assistant about this cleanup before you decide, [as for a rule](#decide-about-each-rule). Ducky sends the text that it saved, so save your own words first.
- A cleanup can also remove a text that something enforces already. The panel names what does it, and what it said when the agent broke the rule in a temporary copy.

If the agent of an accepted cleanup stops before its pull request, the line **Cleanups** offers **Show it again** and **Leave it**.

### What the Gardener can do

It changes no file of the project, and it never pushes, comments or opens a pull request. To prove that something enforces a text, it breaks the rule in a temporary copy and runs the check or the test there. So it runs code of the project. Its prompt says to use test data only, a separate copy and a free port, and never your running copy. It can only send its proposals to Ducky, with a key for this one answer. **This is a prompt and not a sandbox**, as for [the agent that learns](#what-the-agent-can-read-and-do). So you read each cleanup before you accept it.

## Principles and goals

Two files of a project tell its bots how you choose. The **principles** say what to take when two options are both good. The **goals** say what success is, with a number. An agent proposes them from what you decided before, and you accept each line. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/plants/workflow): open the line **Principles and goals**, then choose **Open the principles and goals**.

A project without these files works as before. No bot reads them until they are on the default branch.

### What a good line says

This is a good principle for an app about plants. It says what you give up:

```md
## Work without a network

- When: a feature could need the network
- Choose: the one that works in the garden, with what the phone has
- Over: the newest data
- Cost: what the reader sees can be a day old
```

"Write clean code" is a bad one. Nobody would choose the opposite, so it decides nothing.

This is a good goal. A command prints its number:

```md
## Start quickly

- For: the whole app
- Measure: time from the tap to the list of plants
- Command: `npm run measure:start`
- Today: 1.9 seconds
- Target: 1 second
- Must not get worse: the photos in the list stay sharp
```

"Make the app better" is a bad one. Nobody can tell when it is reached.

The files are `docs/principles.md` and `docs/goals.md`. Under **Use other files**, you can give other paths. You can also write the files yourself. Each line starts with `## ` and its own name. A file has at most 8 principles or 6 goals, and 6,000 characters. The page says when a file is missing, too long or not readable. The bots then work without it.

The higher principle wins when two apply. The first goal is the main one.

### Ask for a proposal

The project needs an [Assistant](#create-the-bots-of-a-project). In the tab **Workflow**, open the line **Principles and goals**, then choose **Open the principles and goals**. Choose **Propose**. One new agent reads the project, the two files and what you decided: your answers to the bots, your merges after a question, the plans that you refused, with your reason, and the rules and lines that you refused. It can also read what people wrote on the pull requests from before Ducky, if they can write in the repository.

- With fewer than five decisions and comments of yours together, a principle can come only from your answers to its questions. It asks you up to five. Answer one or more, then choose **Propose again with your answers**.
- Each principle shows the decisions that it comes from. If there is only one, the page says so. Read that one well.
- For a goal, the agent runs its command once and shows what it printed. If that does not work, the goal says **Not measured** and the smallest next step.
- Only you choose a target. A goal with a number needs one before you can accept it.

Choose **Accept** or **Refuse** for each line. **Change** opens its text, and the arrows move it. **Discuss** asks an Assistant about it before you decide, [as for a rule](#decide-about-each-rule). **Apply** starts an agent that writes the exact text in one pull request. **Only you merge a pull request that touches these files**, also where [Ducky merges the others](#let-ducky-merge). A refused line does not come back in the same words.

No new proposal starts until a pull request has the accepted lines. If the agent stops before that, or if you close its pull request without a merge, choose **Show the proposals again** or **Close**.

**Close** drops the proposals, and you cannot undo it.

### What the bots do with them

The bots that write code, design, decide or talk about the project get the names of the two files. They read them from the default branch, so a change in a branch does not count. After an important choice, they write **(principle: its name)** or **(no principle)**. A principle never replaces the task or a safety rule, and gives no bot more rights.

When a task is about a goal, the bot measures it before and after its work, and puts both numbers in its report. They are the proof of the criterion in the line [**Proof**](#see-the-proof-of-each-success-criterion), and for the [final check](#end-with-a-final-check). It does not accept the goal as reached if the number did not move, or if it is only in the pull request.

Ducky never runs the command of a goal. An agent runs it on your Mac, with your rights, so read the command before you accept it.

### How often a principle is used

Under each principle, the page says in how many works a bot named it, and in how many of these you then wrote your own answer about the same work. This number is approximate, because your answer can also agree, or be about something else. The page also counts the choices without a principle. A principle that nobody names can go. If you often write another answer, correct it.

The bots write these names themselves, so the numbers show what they said and not how they thought.

### Test the principles

**Test the principles** asks if a bot would choose like you. For this, Ducky keeps up to ten of your decisions aside, about one of three. It never keeps one that the agent that learns has read, or one with [**Never again**](#your-corrections-become-rules), so a test can have fewer. No proposal has them, and the page says how many there are. A test needs five kept decisions, so about 15 of your answers to a final check, to a blocked agent, about a design or about the end of a task. What you do after the evaluation of an idea does not count here, and only reaches the proposals. Ducky keeps some only when it looks for proposals.

Ducky copies your decisions, with the question and your words, into its database on your Mac. Nothing removes these copies, unlike the texts of the reports and the findings, which go after 90 days.

1. A first agent turns each kept decision into a situation with 2 to 4 options. It does not say what you chose. A decision that cannot become one goes back to the proposals.
2. Another agent reads only the principles and the situations. It chooses, and names the principle that decided.
3. Ducky compares the choices with yours.

The result has three numbers, for example **4 like you, 1 different, 1 without a principle**. For each different one, read both answers. Then say what is wrong:

- **The principle is wrong**: the next proposals get this decision, the principle and what it led to, until the file has other words for this principle.
- **My old answer is wrong**: the decision does not count any more.

Neither is in a later test. You can also test what you accepted before you apply it. When the principles change, the result is marked as old.

**A good result gives no right.** It has few decisions, and the agents work on your Mac without a sandbox. The prompt forbids them to look for your answers, but nothing stops them.

## Read an agent's answer

Open an agent and read **Last message**. It shows the last thing that the agent wrote to you, without its reasoning, its tool calls and your own messages. While the agent works, the panel says that this is not its final answer, and reads it again after each refresh. **Linked work**, with the tasks and pull requests of the agent, is just above the message. When the agent has written nothing, there is no **Last message**. Try it in the [demo](http://127.0.0.1:4179/?demo), with the agent **Fix native input focus… · Reviewer**.

- A long message starts shortened. Choose **Show all** to read the rest, or **Copy** to copy all of it as Markdown.
- An answer can quote a stranger. Ducky shows HTML as text, loads no image and opens only `https` links.
- Ducky reads the message when you open the panel, and does not store it. When a step of a plan needs you, Ducky also reads it for the [Chief of Staff](#create-the-chief-of-staff), and for the [conversation of a task](#talk-to-the-chief-of-staff-about-a-task), when it asks for the answer of one of its agents. It stores only the answer of a blocked agent, with its workflow, if you [let the Chief of Staff answer it](#let-the-chief-of-staff-answer-a-blocked-agent). The agent does not start, and stays unread in Paseo or Orca.
- **With Paseo**, some older conversations are not in its local database. Paseo would have to start the agent to read them, so Ducky asks you to open it in Paseo.
- **With Orca**, Ducky can read the latest 100 entries of a conversation. The panel says so when Orca gives only a part.

You cannot answer from Ducky. Open the agent in Paseo or Orca.

## Review an agent's changes

Open an agent and read **Changes**. It lists the files that differ from the default branch in the agent's checkout, including work that is not committed. For a task that [started from the code of another one](#what-a-step-can-wait-for), it lists only its own changes. Select a file to read its changes. Files that Git ignores are never shown. Ducky says so when several agents share the checkout. The CI result appears when the linked pull request has one. Ducky only reads the checkout.

## Find forgotten work and clean up worktrees

A worktree is a copy of a project where an agent works. Open **Worktrees** to choose the ones to clean and the ones to keep. The page lists every worktree of the projects in Ducky, including the ones without an agent. Ducky checks them project by project when you open the page or choose **Refresh**. Checking many worktrees can take a while, and the other pages keep refreshing. Try it in the [demo](http://127.0.0.1:4179/?demo#worktrees).

| Section            | What it holds                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ready to clean** | All its work is on GitHub, or in the default branch for a project [without GitHub](#use-a-project-without-github), no agent is running, and its task or pull request is finished or nobody worked there for seven days                            |
| **Needs a look**   | Its work is finished or had no activity for seven days, but some files are not committed or some commits are not on GitHub, or not in the default branch for a project without GitHub. Or Ducky could not check everything. Or its folder is gone |
| **In use**         | An agent is running or waiting there, there was activity in the last seven days, its task or pull request is open, Ducky never removes it, such as the main checkout, it is the [reading folder](#the-reading-folder), or you chose to keep it    |

**Needs a look** and **In use** are closed when you open the page. Click one to open it. Each row has the title of its task, or else of its pull request, its agent or its branch. Below, it says why the worktree is in this section and what you can do. **Details** has the path, the branch, the commit, the files, the agents and the pull request.

To clean up, on your Mac or on a paired device:

1. Select worktrees under **Ready to clean**, or choose **Select all**. With a filter, **Select all** only takes the rows on screen. Nothing is selected when you open the page. Under **In use**, you can also select [the ones that you used lately](#clean-a-worktree-that-you-used-lately).
2. Read the bar at the bottom. It has the number selected, their total size and what is deleted: everything in the folders, including the files that Git ignores, such as build output and local settings. The branches stay.
3. Choose **Clean up**. This is the confirmation, and no other window opens. Ducky checks each worktree again just before it removes it. If something changed, it keeps the worktree and says why. If the removal does not start at all, the bar says why and your selection stays.
4. Watch the rows leave. Each worktree leaves the list and the numbers as soon as it is removed, and the line at the bottom gives the progress. At the end, this line has the number removed, the number that stayed and the space that was freed. **Show the removed worktrees** opens their titles.
5. Read why the others stayed. A worktree that stayed, or whose removal is not confirmed, keeps its row with the reason until you choose **Dismiss**. If every worktree was removed, there is nothing more to read. The line then also goes away when you leave the page.

Ducky also brings you to these worktrees when there is something to clean:

- The home page, **Overview**, shows the number of worktrees that are ready to clean and their total size, with **Clean up**. This includes pull requests merged on GitHub and tasks completed outside Ducky, but not the worktrees that you keep. The size says **at least** while Ducky does not know all of them.
- After you [merge a pull request](#merge-a-pull-request) in Ducky, the page offers **Remove its worktrees** as soon as one of them is ready to clean. You then see only the worktrees of the author, the reviewers and the fixers. The ready ones are already selected, and the others say why they stay. If you ignore the offer, nothing is removed. If you merged from the page of its project, the button opens the tab [**Code**](#clean-up-one-project) of this project, even if you went to another page since. If you merged from somewhere else, it opens the page **Worktrees**.
- The card of a completed task has **Remove its worktrees**. It shows only the worktrees of this task, and the ready ones are already selected. If you opened the task from its project, you stay in this project. From somewhere else, such as the home page, the button opens the page **Worktrees**.

If the project has no worktree to remove for this task or pull request, because they are in another folder, the button also opens the page **Worktrees**.

**Show all** shows the full list: all the worktrees of the project in its tab **Code**, or those of every project on the page. **Back** returns to the screen where you chose **Remove its worktrees**. The line on the home page shows the last check and starts none. Ducky checks a project when you open or refresh its list, and again after a merge, a completed task, a removal, or when its computer connects.

- **Keep** moves a worktree to **In use**, so **Select all** and the numbers leave it out. It changes nothing in Git, Paseo or Orca. Ducky remembers it after a restart and on your other devices. **Stop keeping** puts the worktree back in its section.
- A new check keeps your selection. A worktree that changed, for example because an agent started there, leaves it, and the page says so.
- Ducky measures the sizes in the background. The bar says when the total is partial, and you can clean up before every size is known. The freed space is an estimate, because folders can share files on the disk.
- The removals run on the Mac, so they continue when you close the page or lock the phone. Every device shows the result, in the list where you started. If you left before the end, the line is there when you come back. It stays until you choose **Dismiss** or start another removal. If every worktree was removed, it also goes away once you saw it and left.
- Ducky removes one list at a time. While it works, another device cannot start a second one.
- If Ducky restarts in the middle, the worktrees that it did not start stay. It does not continue by itself, and the result says so.

How Ducky decides:

- The work of a worktree is finished when its task is complete, or when its pull request is merged or closed. This includes the worktrees of the reviewers and fixers. A worktree with several tasks waits until all of them are complete, and an open pull request always keeps it. A commit that is newer than the merge is new work, so that pull request does not count. When Ducky cannot read a task, it keeps the worktree. When it knows no task and no pull request, the worktree is ready to clean after seven days without activity. Before that, you can [select it yourself](#clean-a-worktree-that-you-used-lately). When only an agent that [looked at the project](#the-reading-folder) worked there, it is finished as soon as this look is over.
- Activity is the last commit or checkout, the last change of an uncommitted file, or the last update of an agent. Commits count as published when a branch on GitHub or an open pull request has them, or when a merged pull request ended on the same commit. In a project [without GitHub](#use-a-project-without-github), only the commits that the default branch has count, on this Mac or on the origin of the folder.
- Ducky also looks for work that no file shows. Commits that are only in `git reflog` or in a submodule count as commits that are not on GitHub. A worktree with an unfinished rebase or merge needs a look.
- Paseo or Orca removes the worktrees that it manages, and also closes their agents and terminals. Paseo may run the teardown commands of the project. Git removes the others. Ducky never forces a removal.
- Ducky never removes the main checkout, the workspace of a linked project, or a worktree that contains another one.
- Git and Orca remove a worktree with submodules only by force, so Ducky keeps it unless Paseo manages it.
- When a folder is gone, Git still lists its worktree. If you select it, Git only forgets the entry. **Select all** never takes it, because you may have moved the folder. In this case, run `git worktree repair <new path>` in the project instead. The row has no checkbox if the entry still holds staged changes or commits that are nowhere else.

### Clean a worktree that you used lately

You do not have to wait for seven days when a worktree has nothing to lose. Under **In use**, its row says "Nothing to lose, but used in the last 7 days", with the date of the last use, and it has a checkbox. The [reading folder](#the-reading-folder) has one too. The other rows of **In use** have none.

A row has this checkbox when all of these are true:

- It has no file that is not committed, and no commit that is missing from GitHub. In a project [without GitHub](#use-a-project-without-github), no commit is missing from the default branch.
- No agent is running or waiting there, and Paseo and Orca both answer.
- Its task and its pull request are not open, or Ducky knows none.
- Nobody worked there in the last hour.
- You did not choose to keep it, and Ducky can remove it.

You select these worktrees one by one. **Select all**, the number on the home page and the offer after a merge never take them. The bar at the bottom says how many of the selected ones come from **In use**. Ducky checks all these conditions again just before the removal. If one changed, the worktree stays and its row says why. The branch stays, as for the others.

### The reading folder

Three agents read a whole project and only propose: the one that [learns from the reviews](#learn-from-the-reviews), the [Gardener](#let-a-gardener-find-what-to-clean) and the one that proposes the [principles and goals](#principles-and-goals). They share one worktree, the **Reading folder**, so each look does not leave a worktree behind. Two looks at the same commit can read there at the same time. The project has one for each tool, Paseo or Orca, on the computer where the agents work.

- Before each look, Ducky gets the latest code from the default branch and moves the folder to it. The folder has no branch. Your main folder does not move.
- Ducky moves it only when it has nothing to lose. With a changed file, or a commit that is nowhere else, Ducky leaves it as it is and makes a new one for this look. The old one is then a worktree like the others.
- When another look reads there at another commit, or when somebody else works there, the new look gets a worktree of its own. That one is **Ready to clean** as soon as its look is over, without the seven days.
- When Git, a tool or the computer does not answer, no look starts. The page says why after a click. A look that starts by itself waits and tries again.
- It is under **In use**. **Select all** and the number on the home page leave it out. You can select it yourself and remove it when no agent works there. The next look makes another one.

### Clean up one project

Open a project and choose **Code**. Below the pull requests, **Worktrees** works like the page **Worktrees**, with only the worktrees of the repository of this project.

- Ducky checks them when you open the tab and when you choose **Refresh**, without waiting for the other projects. After a merge, or when another computer connects, it checks only the projects concerned. The last result stays on screen during a new check, or when a check fails.
- **The address** keeps this list, also when it only has the worktrees of a task or a pull request. A reload shows the same.
- **Select all** and **Clean up** only cover this project. You stay in the project, and the result is in the tab. A selection in one project is not in another one, nor in the page. **Keep** counts everywhere.
- Ducky does one cleanup at a time. While one runs from another page, the buttons are disabled and the page says why.
- When several projects in Ducky use the same repository, each one shows the same worktrees and names the others.
- A project without tasks has no page of its own. Its worktrees are in the page **Worktrees**.

Try the tab in the [sample project](http://127.0.0.1:4179/?demo#projects/browser/code).

## Send an agent's work to GitHub

When a finished or idle agent has uncommitted changes or commits that are not on GitHub, its panel shows a button. Its task has the same button in its card or under **Agents**. **Open PR** is for a branch without an open pull request. **Push to #13** updates the one that is open.

1. Choose the button. Check the branch, the number of changed files and the complete message.
2. For a new pull request, choose whether to **Open as a draft**. Ducky remembers the choice for this project.
3. Choose **Send**. The agent runs the checks of the project, commits its own work, pushes its branch and opens or updates the pull request. If a check fails, it stops without pushing. Ducky itself makes no commit and writes nothing to GitHub. For a name from the rule of your project, it only sets in the Git settings of the repository where a push of this branch goes.

The message allows this action only, with [what the project asks for its pull requests](#let-a-project-say-how-the-bots-work). It forbids a force push, a merge and a push to the default branch. A new pull request gets a line that links it to the task: `Fixes #12`, or `Asana:` with the address of the task. For a [sub task](#split-a-big-task-into-sub-tasks) of an issue, the line is `Part of #12`, which does not close it. A sub task of a task in Asana, or of one that you wrote in Ducky, gets no line. The task is the one the agent started with, even if you reused the agent later. When Ducky does not know it, or found it only by a matching name, the confirmation says that no task will be linked.

If the instructions of your project, such as its `AGENTS.md`, say to wait for CI after a push, the agent waits for the result. If CI fails, the message allows the agent to push a fix to the same branch, as often as these instructions say. The same is true when an agent fixes conflicts, feedback or findings. After each push, the agent also updates what the project asks for the pull request. In any other project, nothing changes.

GitHub usually starts no CI for a pull request with conflicts, so the agent does not wait for it then. It ends its work and says that CI did not run. It solves the conflicts only if you allowed that. In a [workflow](#let-the-bots-continue-the-work-of-each-other), the fix of the conflicts can then start. Without conflicts, the agent also stops waiting if CI has not started two minutes after the push.

- **Request sent** stays until the agent finishes. If the agent still has the label **Not pushed** then, open it to read why.
- **Not confirmed** means that Paseo or Orca did not answer. Ducky never sends the message again by itself, and starts no other agent in that worktree until the agent shows new activity.
- The button is disabled, with the reason, when another agent works in the same worktree, except the bots of a [review in Ducky](#review-in-ducky-before-the-pull-request) that only read there, when Paseo, Orca or GitHub does not answer, or when the agent cannot receive a message.
- When several agents share a worktree, only the last one that could edit it has the button.
- There is no button for work in the main checkout of the project, on the default branch, or on a detached HEAD.

## When a tool does not answer

If Paseo, Orca or Git does not answer, your linked projects stay in the list and on their page. The page says what did not answer and how old the information is. For Paseo and Orca, it says so from the second failure in a row, because one alone is often short. Ducky tries again at each refresh, and you do not need to reload the page. To see this, open a project in the [demo](http://127.0.0.1:4179/?demo#projects) and choose **Simulate: Paseo does not answer**.

- You can still read the last known tasks, agents and pull requests. If Ducky restarted since the last answer, it shows the saved name and repository, and agents can be missing.
- Actions that need the silent tool are disabled and give the reason. If the other tool also knows the project, you can start a new agent there.
- A planned agent waits. It is not cancelled. A workflow waits too, and says for what.
- You get no notification, and nothing appears in **Since you left**, because a tool stopped or came back.
- The same applies to a tool that answered before and is not found now, for example while it updates. If you removed it for good, set `DUCKY_ORCHESTRATORS` in `.env` to the tool that stays, then run `npm run setup`.

Sometimes everything answers, but not what you linked: another GitHub address or none, no workspace, or two projects with the same name. One such answer can be wrong, for example when the Mac is very busy.

- For five minutes, the project stays as it was, with a notice that says what Ducky read. Ducky checks again. Nothing starts in the project, and an action gives the reason. You get no notification.
- After five minutes, the project is unavailable, and its workflows need you and say what to do. You get one notification for the project, not one for each task.
- As soon as the answer is right again, the workflows continue by themselves. A task that was ready stays ready.
- If only one of Paseo and Orca does not show the project, the project stays. Only the steps that need that tool wait, with the same five minutes and the same notification.
- The log of Ducky has the start and the end, with the exit code of Git and the kind of its answer. It never has the address, because an address can hold a password.

**Project unavailable** appears when Ducky is certain, and gives the reason:

- The project was removed from Ducky.
- Every tool answered and none knows its workspace.
- Several projects in Paseo have the same name, so Ducky cannot tell which one has the workspace.
- The checkout now has another GitHub repository.
- The link was removed, or the address is wrong.

## What Ducky reads, and when

Ducky reads only the tasks at work and the project that you have open. More projects, or a longer history, add no read.

| What Ducky reads                                                    | When                                                                                          |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The tasks at work: their agents, tasks, worktrees and pull requests | Every 15 seconds with a page open, every minute without one                                   |
| The open project, with its lists, its main branch and its results   | Every 15 seconds while its page is open                                                       |
| The pull requests that ask for your review, in one request          | Every minute, or every 2 minutes with [few requests left](#when-few-github-requests-are-left) |

A task is at work while a workflow, a design, a plan or a completion about it is not over, or while an agent on it runs, waits or has something that you did not read.

- **The other projects** show what Ducky read last. **Up next** says how old a list is after one hour. **Pull requests**, **Reviews** and **Worktrees** ask project by project when you open them or choose **Refresh**, and say when each project was read.
- **Needs you** keeps the plans, lessons, principles and cleanups to decide of every project, because Ducky has them in its database.
- **A decision** of Ducky, such as a start or a merge, reads its own project again first.

In a project that is not open, you get no notification about new tasks, about your pull requests without a task at work, or about its main branch, also when it has a task at work. So a merge by Ducky can break a main branch without a notice, until the next merge there needs it. A broken branch that Ducky knows stays in **Needs you**, with its age after one hour, until a read finds it repaired. Open the project to read it.

Some things show only on the page of their project:

- A pull request without an agent, a branch or a task at work, also when its description names a task.
- A notice that the pull requests of a project may be incomplete because **Code** is paused, when nothing in it is at work.

Ducky looks for the bugs that came after a merge, and counts the cost of a task whose pull request is not part of the work, while the project is open.

## When few GitHub requests are left

GitHub gives your account 5,000 points for each hour, and each request costs one or more. Ducky, your agents and your own commands share them. Ducky asks for as little as it can, and leaves the last points to the work.

Open [Settings](http://127.0.0.1:4179/#settings) and look at **GitHub**. It has the points that are left, when they start again, and about how many Ducky used itself. The rest is what your agents and your own commands used. Ducky knows this from the answers of GitHub and asks nothing more for it.

| Points left      | A project where something happens | A quiet project                                      | Workflows, plans, merges and your clicks |
| ---------------- | --------------------------------- | ---------------------------------------------------- | ---------------------------------------- |
| 1,500 or more    | As soon as before                 | Pull requests every minute, the rest every 5 minutes | As soon as before                        |
| Fewer than 1,500 | Every 2 minutes                   | Every 15 minutes                                     | As soon as before                        |
| Fewer than 500   | Not read                          | Not read                                             | As soon as before                        |

- A project is quiet when no agent works in it, none of its workflows or plans waits for GitHub, and its page is not open. When you open it, you see its last data at once, with its age, and Ducky reads it again. Below 1,500 points, it does so only when the data is older than 2 minutes. Below 500, choose **Refresh** to read it again.
- While the page of a project is open, Ducky reads its issues every minute, or every 2 minutes below 1,500 points. So a new link between two issues appears there too. Without the page, Ducky reads them when GitHub reports a change, or after 5 minutes.
- Below 1,500 points, the page says that Ducky reads GitHub less often, why, and until when. This is not a problem, so you get no notification. It ends by itself when the points start again.
- Below 1,500 points, Ducky does not [prepare its own updates](#update-ducky). **Update** still works.
- **Refresh** reads again what is on screen, also with few points.
- A launch, a merge and each step of a workflow always check the newest answer of GitHub.

### When the limit is reached

GitHub then refuses every request until the end of the hour, those of your agents too. Ducky asks nothing before that end, and starts again within a minute after it. If GitHub gives no end, Ducky waits a minute, then longer each time, up to 15 minutes.

- Ducky keeps the last data. The page of a project says how old its pull requests are. **Refresh** says when GitHub can be asked again.
- Workflows, planned agents, plans and final checks do not stop. Each one says that it waits for GitHub, and goes on by itself. This time does not count in the day that a final check waits for CI.
- A launch or a merge that you ask for is refused with the reason. Try again after the end.

### If the limit is reached often

1. Look at **GitHub** in **Settings** near the end of an hour. If Ducky used only a small part, your agents or your own commands used the rest.
2. Read the lines with `points left` in `~/.ducky/server.log`. There is one for each hour, with the points left, about how many Ducky used, and which of its reads used the most.
3. Tell your agents to look at GitHub less often, in the instructions of the project. An agent that waits for CI and asks every few seconds uses the most. The messages of Ducky already ask for one look a minute at most.
4. [Let fewer agents run at the same time](#choose-how-many-agents-run-at-the-same-time).

## Merge a pull request

**Merge** appears on your own pull request when it is ready: in **Pull requests**, in **Needs you** and on the [board](#open-the-board) of its project, in its panel and in the panel of its task. Try it in the [demo](http://127.0.0.1:4179/?demo#pull-requests). Ducky merges after you confirm it, or after a final check in a project where you [let Ducky merge](#let-ducky-merge). It uses the account of `gh`. The only other thing that Ducky itself does on GitHub is to [run checks again](#run-the-checks-again), when you ask for it.

1. Choose **Merge**. Ducky reads the pull request again on GitHub.
2. Check the base branch, the number of commits and changed files, the issues that GitHub will close, the unresolved comments, and the agents that are not done with it. It also names the tasks that [will then have conflicts](#see-which-tasks-conflict-with-each-other), those that Ducky could not compare, and the [planned agents](#plan-an-agent-for-later) that wait for this merge. If Ducky left out some tasks of the project, it says how many. When a test took [images](#see-what-a-pull-request-changes-on-screen), the first pair is there too. Once a bot of the workflow ended, **Success criteria** says how many [are proven](#see-the-proof-of-each-success-criterion).
3. If the repository allows several methods, choose one. Ducky remembers the last one for each repository.
4. Choose **Merge** to confirm, or **Cancel**.

A pull request is ready when its CI passed, it has no conflicts, nobody requested changes, it is not a draft and GitHub allows the merge. In a stack, merge the first one before the next. If GitHub keeps the merged branch, change the base branch of the next one on GitHub first, or its work would stay in that old branch. This does not apply to a branch that already received pull requests, such as `staging`. Otherwise the panel shows **Not ready to merge** with the reason. Unresolved comments and working agents do not stop you.

- A pull request without CI has no button. Merge it on GitHub. The same applies when the base branch uses a merge queue.
- Ducky never goes around the rules of the repository, also when your account could.
- The merge deletes no branch and no worktree. If the repository is set to delete a branch after a merge, GitHub does it, and the confirmation says so. Ducky then offers to [remove its worktrees](#find-forgotten-work-and-clean-up-worktrees).
- An Asana task stays open after the merge.
- If the pull request changed since you opened the confirmation, nothing is merged. Choose **Try again**, read it, then confirm again.
- If the merge is [not confirmed](#what-a-click-shows), it may have worked. Look at the state of the pull request before you choose **Try again**.
- If the branch that receives it is broken or was not tested, a note next to **Merge** says so. You can still merge, because this can be the repair.

## Repair the main branch

After each merge, Ducky looks at the checks of the main branch of your projects. This is the default branch on GitHub, so it can have another name, such as `develop`. Ducky uses its real name everywhere. When the checks passed or still run, Ducky says nothing. When you have something to do, the page of the project starts with a notice. Try it in the [sample project](http://127.0.0.1:4179/?demo#projects/recipes).

- **main is broken** means that a check failed on the latest commit.
- **main was not tested** means that the checks of the latest commit did not start or did not finish, 10 minutes after the merge. The notice gives the reason when Ducky knows it, for example a spending limit on GitHub, or a computer for CI that is off.

The notice names the first merge since which the branch did not pass, how long ago it was, and the checks that failed. Each of them has a link to GitHub. The same item is in [**Needs you**](#see-what-needs-you), beside every page and on the page of the project. Select it to go to the notice. If two projects use the same repository, the panel shows it once.

You get one [notification](#turn-on-notifications) when the branch breaks or was not tested, only if you merged or pushed the change that caused it. You get another one when it passes again.

### Fix main

1. In the notice, choose **Fix main**.
2. Choose the bot. Only a bot that writes code can do it. Choose **See the full prompts** to read what it is told: the commit, the checks that failed and the merge that caused it.
3. Choose **Start**. It starts now, because a repair cannot be planned for later.

The agent finds the cause first. Then it opens one pull request, with the smallest fix or with a revert. It never pushes to the main branch. If the cause is not in the code, it says so and opens nothing. After that, the repair follows [the workflow of the project](#let-the-bots-continue-the-work-of-each-other), like a task.

While the agent works, or while its pull request waits for a merge, the notice says who repairs the branch and links to it. The branch does not need you then, and nobody can start a second repair. If the agent ends without a pull request, **Fix main** is there again.

### Run the checks again

For a branch that was not tested, the button is **Run the checks again**. Ducky asks you to confirm, because it then writes to GitHub with your account. It changes no code. First remove the reason, for example start the computer for CI, or the checks will not start again.

GitHub does not allow it for each commit, for example when no check was ever created. The notice then says **GitHub cannot run them again**.

### What to know

- Planned agents and workflows continue. Only the [merges that Ducky does](#let-ducky-merge) wait, except the one of the repair.
- A project without checks on its main branch shows nothing.
- **A commit for which CI does not start on purpose counts as not tested.** This happens when a workflow ignores some files, for example a change of the documentation only. The notice stays, and Ducky merges nothing by itself, until a later commit passes. You can merge by hand. To avoid it, let one small check run for each commit. A commit where CI starts but skips every check changes nothing: the commit before it still counts.
- Ducky reads a branch that passed again when GitHub reports a change, or after 10 minutes. It reads any other branch every two minutes, or less often in a quiet project or with [few requests left](#when-few-github-requests-are-left). If GitHub does not answer, the last known state stays, and the notice says how old it is. Ducky never says that a branch is broken without an answer. If it never got one, the page of the project says that it could not read the checks.

## Interpret live results

- Each agent has [one label](#know-what-an-agent-still-needs) that says what remains to do. In a project, the list **Needs you** has the agents with the label **Needs an answer**, **Needs you**, **Not pushed**, **Not merged** or **To read**. Choose **Show all** to see them on the [board](#open-the-board). Ducky leaves the read state to Paseo and Orca. Agents waiting on subagents or background work count as running.
- When you start new work on a task, its agents that ended before leave **Needs you**, also when they failed. The same happens when you reuse an agent, or ask one to push its work, open a pull request or fix conflicts. If the work is about a pull request without a task, it applies to the agents of that pull request. The panel of the agent says why, for example **Cleared: you started PR reviewer on this task after it**. Choose **Show again** to put it back, until you open it in its tool or start something new. The agent stays unread in Paseo and Orca. These agents stay in the list:
  - An agent that has [an older security problem](#what-is-never-public) for you to read.
  - An agent that is **Not pushed**, that waits for your input, or that ended after you started the new work.
  - An agent that is linked to the task only by a matching name.
  - An agent whose task got only a planned agent that started by itself, or a launch that is not confirmed.
  - An agent whose branch Ducky could not check on GitHub, until it can.
- A pull request in **Needs you** shows all its reasons, the most urgent first: failed CI, conflicts, changes requested, review requested, ready to merge, no activity. **Ready to merge** is for a pull request that has the [**Merge**](#merge-a-pull-request) button. While a [final check](#end-with-a-final-check) goes on or asks you, the card of the workflow speaks for it. **Has conflicts** and **No activity** are also only for pull requests that you wrote, drafts included. **No activity** starts seven days after the last update on GitHub, and a comment counts as an update. It sends no notification. To remove it, open the pull request and choose **Hide**. It returns only after the pull request changes and is then quiet for seven days again.
- GitHub can need time to decide if there are conflicts. Until then, Ducky keeps the last known answer, or shows nothing.
- **Pull requests** groups a stack, which is a set of pull requests that build on each other's branches in one repository. [Merge](#merge-a-pull-request) from the top. A pull request that merges `main`, `master`, `develop` or the default branch starts no stack. The panel of a pull request opens the one it builds on and the next ones. Ducky only knows the pull requests it lists, so the one it builds on can be missing when someone else wrote it.
- Check the agent and project before interrupting a run. **Open in Paseo** requires the desktop app and a local session link.
- Start an agent from the work it is for. In a linked project, open a task and choose **Start**, or open the panel of a pull request or an agent and choose **New agent**. For a question or an idea without a task, use a [conversation of the project](#talk-about-a-project). In a project without a task list, choose [**New work**](#write-the-work-yourself). For other work without a task, start in Paseo or Orca, or create a task first. Ducky still shows the agent.
- You can also start an agent on a task that you open outside its project, for example from the search. If the page of another project is on screen, the task asks you to open it in its own project first. A pull request that belongs to no linked project has **Start an agent** for this. For work that belongs to no linked project, the form has the field **Project**. Choose where the agent starts. With only one project in Ducky, it is already chosen. A pull request starts in the project of its repository. The agent is independent and gets a fresh worktree from the default branch of that project. Without a project, the button is disabled and says so. A task that belongs to a linked project starts in that project from `origin/HEAD` and appears there, without this field. If Ducky cannot read a project's tasks or its workspace to check this, it refuses the run. Start the task from its project instead. Work that needs a linked PR is available in projects only. Agent instructions can change files.
- Allow five minutes for changes to Asana tasks to appear, and one minute for issues while the page of their project is open. On the home page, a change that GitHub does not report with the issue, such as a link between two issues, can take five minutes, and so can any change of an issue [in a quiet project](#when-few-github-requests-are-left). Outside your linked projects, Ducky reads only the tasks that an agent or a pull request names, and those that block a task or wait for it. Ducky changes a task only to [complete a GitHub issue](#complete-a-task-that-needs-no-pull-request). Starting a run sends work to the orchestrator.
- Allow one minute for changes of pull requests, also in a project where nothing happens. It can be longer when [few requests are left](#when-few-github-requests-are-left). Ducky lists up to 100 open PRs you authored and 100 that request your review, in the repository of each linked project. Ducky reads Asana task URLs on `Asana:` lines. If the PR has no such line, Ducky checks the entire description. A PR is linked to an issue when it closes that issue, for example with `Fixes #12`. Only mentioning an issue does not link it. Ducky checks for reruns when job names repeat. CI totals exclude neutral and skipped checks. A pull request without any other check shows no CI result, and it needs only an approval to be in **Approved**.
- All your tabs and devices share the refreshes: one of the [tasks at work](#what-ducky-reads-and-when), and one for each open project. A page shows the last result at once. If that is more than a minute old, the page says how old it is. **Refresh** reads again what is on screen, and names what did not answer in time.
- After a restart, the page shows the last one at once and says **Checking what changed**. Meanwhile, Ducky refuses what would start or change something. Pairing, notifications and updates still work. For this, Ducky keeps the home page, the page of each project that you opened, the last task list and main branch of each project, with their task titles, in `projects-pages.sqlite` next to the database. The [daily copies](#restore-the-database) do not have this file.
- After you change something, Ducky reads the projects that it touches first, and the others just after. An older answer never replaces a newer state of a task or a pull request.
- When refreshes take more than 5 seconds, `~/.ducky/server.log` has one line that says which part was the slowest.
- When a list has expired, Ducky reads it in the background and shows the older one until the new one arrives.
- If a source fails once, Ducky keeps its last data and tries again. If it fails again, a notice gives the reason and the age of the data. The other sources stay up to date.
- When GitHub's request limit is reached, Ducky stops asking until [the limit ends](#when-the-limit-is-reached).
- `~/.ducky/server.log` has one line when a source starts to fail and one when it works again, with the reason and the duration. Every hour, it also has [one line about the points of GitHub](#if-the-limit-is-reached-often). It holds no titles, names or IDs.
- When another computer takes too long, `~/.ducky/server.log` has a line, and a second one if the answer still comes:

  ```
  Another computer (1) · slow · agent tool · no answer after 2.5 s · connected, answers in 0.1 s · Ducky 0.0 s behind · load 20.3
  Another computer (1) · slow · agent tool · answered after 8.4 s
  ```

  The number is the place of the computer in **Settings**, **Computers**. After **slow** comes the part that was slow: the connection, Git, files, the agent tool or another command. The time of the connection is that of a very small question, so a short one means that the connection is good. **Behind** is how long Ducky itself was busy, and **load** is the load of this Mac. If one of these two is high, this Mac is the probable cause.

## Know what an agent still needs

An agent has the first label of this list that applies. It is the same on every page.

| Label               | Meaning                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Working**         | It is running                                                                                                                                         |
| **Needs an answer** | It waits for you, or it failed. Not when it waits with a question that its task handles: it is then **In a workflow**, and its task shows who answers |
| **Needs you**       | It found [an older security problem](#what-is-never-public), or Ducky cannot tell. Read its answer                                                    |
| **Not pushed**      | Its worktree has changes or commits that are not on GitHub                                                                                            |
| **Not merged**      | The same in a project [without GitHub](#use-a-project-without-github): its worktree has changes or commits that are not in the default branch         |
| **Finished**        | Its pull request is merged or closed, or its tasks are completed                                                                                      |
| **To read**         | It ended, and Paseo or Orca marks the result as unread                                                                                                |
| **PR #27 open**     | Its work is in an open pull request                                                                                                                   |
| **Not checked**     | Ducky could not read its worktree or its pull requests. Its panel says which                                                                          |
| **Finished**        | Nothing is left                                                                                                                                       |

A conversation of a project always has the label **Project chat**. It never [asks for you](#they-stay-quiet) in the lists.

- Under **Agents**, a task lists the agents that need you, then those that work, then the others. The finished ones are in a closed group at the end.
- Open an agent that is not running and choose **Mark as finished** to remove it from **Needs you**, also when it failed or waits for you. If work is not on GitHub, Ducky says what before you confirm. The mark changes nothing in Paseo, Orca or Git. **Undo finished** removes it, and new work of the agent ends it.
- When several agents share a worktree, only the last one that could edit it can be **Not pushed** or **Not merged**. In the main checkout of a project, your own changes count too, because Git does not say who made them.

## Trace linked work

1. Open the home page, **Overview**, and select an agent under **Agents**. To find another agent, search for its title with `⌘K` or `Ctrl+K`.
2. Select a task or pull request under **Linked work** to inspect it.
3. For all agents in a linked workspace, open **Projects**, select the project, and choose **Team**. They are under **Agents**.

For agents in the repository of a GitHub project in Ducky, Ducky checks a short prefix of the first user request in the local Paseo database when available.
Put one task or issue URL on the first line or use an `Asana:`, `Issue:` or `Task:` line within the first five lines. For PR reviews, put the PR URL on the first line.
An issue counts only when its repository is linked with **GitHub Issues**, so mentioning the issue of a library does not link the agent to it.
**Mentioned in request** shows a reference, which can point to related work. The lookup passes only matched references to Ducky. Remote Paseo servers and missing local databases skip this lookup.

A pull request lists every agent whose folder is on its branch, the running ones first. Each of them is also linked to the tasks that the pull request names, and keeps its own task. The default branch, a fork and another repository with the same branch name link nothing.
An agent without a pull request of its own appears on the one of its task, if the task has a single one. An agent on the branch of a colleague's pull request does not, even when Ducky does not list that pull request.
A project shows only the agents of its workspace, those launched from it and its [conversations](#talk-about-a-project). For the complete list, open the pull request from the **Pull requests** page. Each row there shows how many agents it has and how many are running.

A matching name alone never assigns an agent to a task. Ducky lists it as **Same name**, and the task stays under **Open tasks** on the board.
Launch from Ducky or, for an Asana task, set the Paseo agent label `asana=<numeric task ID>` at launch. Orca has no labels, and Ducky cannot read an Orca agent's first request, so launch those agents from Ducky to link them. Include the task URL on the PR's `Asana:` line, or write `Fixes #12` for an issue.
PR links in Asana descriptions appear as **Task notes**. These can be related PRs. Check the titles before assuming ownership.

Ducky prioritizes tasks that both agents and PRs reference. Each refresh fetches up to eight new tasks, from your Asana workspace and from GitHub together.
Ducky keeps up to 64 additional task references across refreshes. **Up next** never suggests them.
A missing link means Ducky could not resolve it in the current snapshot. Check source notices and the open PR limits.
