# A launch

In a project, a [bot](bots.md) fills the form. If the bot can do several things there, the form asks which one. A run outside any project asks for that and, if the task belongs to none and several are possible, for a **Project**. It starts from the defaults of the browser. `placeRun` in `server/runs.ts` takes the project of the task first, then this choice. A refresh never changes a field.

`browser/components/NewAgent.tsx` builds the request. Its choices, texts and request IDs are in `browser/lib/forms.ts`. A new field uses `useKept` with a name, because one with `useState` is empty after **Try again**. Each part of the dialog has its own component: `Who`, `DesignStep`, `Team`, `LaunchDetails`, `LaunchNotes` and `Prompts`. `reasons` lists all that can prevent a start, in order. The first that applies turns the main button off and is shown next to it, so a new rule is a new line there. What the owner must read before a start goes in `LaunchNotes`, never in Details, which is closed.

A start has the [computer](computers.md) of its work. `useWhichComputer` in `browser/components/WhichComputer.tsx` chooses it for the form, and the tools, accounts and models follow it.

1. The page builds the prompt with `shared/launch.ts` and shows it.
2. `checkPrompt` in `server/launch-prompt.ts` rebuilds it and refuses a mismatch. It does not compare the starts of a [split](splits.md) (`split` in `Planning`), because Ducky wrote their prompts. `server/runs.ts` starts the runs from outside a project: a task, and a pull request with **Start an agent**.
3. The guard of the tool refuses a task [from outside](outside.md) until the owner confirmed its text. The request ID is reserved in SQLite, then the adapter creates a worktree and starts the agent. On [another computer](computers.md#the-account-there), `chooseAccount` first finds the account of the bot there. `services/orca/at.ts` then selects it. It runs one launch at a time for each provider, because Orca has one active account. A `NotStarted` error releases the ID, since nothing reached an agent.
   - A new agent on a pull request can share the worktree that has its branch. `server/worktrees.ts` finds it for the form, and checks it again before the start.
   - A reviewer of a [workflow](workflows.md) that can share does not choose. The server looks for the worktree, and `fillWorktree` completes its prompt. If the worktree cannot be used, or is taken while the start waits, `NotShared` gives the reason and the same request starts in a new one.
   - `mates` are the agents of the other reviewers of the run that only read. They do not make the worktree busy for this reviewer. One that is not confirmed, that ended or that got a message is not a mate.
   - `alone` runs one start at a time in each shared checkout, for a new agent and for a reused one. The tools list a new agent late, so `occupied` in `shared/launch.ts` also counts recent launches.
   - The tool can add a number to the branch, as Orca does when the name is taken. Compare a branch with `isLaunchBranch`, never with the exact name of `launchBranch`. The builder of a design looks for it only in the worktree of its designer.
   - This is the name on this Mac. The agent of a repair or of the rules of a project opens its pull request itself, so `fillName` in `Planning` gives it a key to [name its branch](publish.md#the-name-of-the-branch).
   - The branch of a shared Orca worktree has the launch ID of another agent. If a launch there is not confirmed, Ducky links it to the only agent that appeared in the worktree within five minutes.
   - The builder of a [design](designs.md) and the teammate who challenges it work in the worktree of its designer. Only `server/designs.ts` can start these launches, and the usual routes refuse them.
   - The [repair of the default branch](health.md#the-repair) has the broken commit in the place of a task. `alone` runs one at a time for each repository.
   - The [rules that the owner accepted](lessons.md) have the ID of their proposals in the place of a task. The route adds the `gate` and the `lesson` of `planning`, so a launch without them is refused.
   - A step of a plan can start [from code that is not merged yet](roadmaps.md#a-start-from-code-that-is-not-merged-yet). `early` in `Planning` has the commit, which takes the place of the default branch, and `fillEarly` says it in the prompt. The record keeps the approved prompt.
   - Only a [workflow](workflows.md#the-final-check) can start a `final-checker` and a `final-fixer`. Their pull request is read alone, because its task can be completed. `fill` completes their prompt just before the start, with the key of the check or with what is missing. The record never has it.
   - Only the end of a [task without a pull request](completions.md) can start a `result-checker`. The agent of such a task gets its own key in `fill` too, so the prompt that the owner read has blanks there. Who begins the work after the [evaluation of an idea](completions.md#the-evaluation-of-an-idea) gets its answer at the end of the prompt, added just before the start.
   - Only a [split](splits.md) can start a `task-researcher` and a `task-splitter`. `fillSplit` in `Planning` puts the key for their answer in the prompt.
   - Only `server/talking.ts` can start a `task-lead`, the [conversation of a task](talks.md). It goes in the worktree of the agent that writes the code, whatever happens there, or in a new one when its tool does not know that worktree. A `final-checker`, a `result-checker` and a `block-checker` are messages to it.
   - Only a workflow can start a `block-checker`, and send a `block-fixer` to a [blocked agent](unblock.md). The answer to the agent of a task without a pull request has the same use. A [design](designs.md) also sends a `block-fixer`, to its designer or its builder, for the Chief of Staff, for the builder or after a click of the owner, and it can have no run yet. `blocked` in `Planning` says so. The message can go to a worktree with changes that are not committed, because its agent goes on with them.
4. The launch is confirmed. Without an answer it stays `uncertain`, and on this Mac it is never repeated. On another computer, Ducky first [looks for it there](computers.md#starts-and-waits).
5. `shared/names.ts` makes the name of the agent, from its task and its bot. Each agent of a repair has "Fix main" in the place of the task. Paseo gets it with the start (`namesAtStart`), and Orca in a second command, `rename`.
   - For a tool that needs the second command, the table `unnamed` has the ID of the start from its reservation until the tool confirms the name, or until a refresh finds that name. A failure or a lost answer leaves it there. It changes nothing else, and the page says it. Ducky stores no title, so the table only has a hash of the name.
   - A review from a pull request names no task. The name then has the task that the pull request links, if the project lists it.
   - `workspaceTitle` names a new workspace in Orca. It is not the name of the agent.
   - The name can have the start of the title of a task, such as "Fix PR #12". So `server/agents.ts` ignores the pull request in the title of an agent that Ducky started, unless its launch has the same one.

## The tool

The code has no list of tools. `tools` of each adapter gives what its orchestrator can start, and `server/tools.ts` keeps the answer for a minute, as `server/quotas.ts` does. The table `toolList` has the names, which `shared/tool-names.ts` gives to the server and the page, and why a tool has no chat (`NoChat`).

- `missing` says at once why a tool cannot start. It says nothing when the last read failed or could not name this tool, because a silent orchestrator is not a tool that is gone.
- A click asks `readAccounts` first, which refuses with 409. A start without a click is held in `server/slots.ts`, before the account. The tool can go away just after that, so `chooseAccount` then answers 502, and the start waits too. Its state then has `queue.tool`, and `isHeldBack` in `shared/waiting.ts` is true for it as for an account: it takes no place, and its time does not count.
- `WithoutChat` means that nothing started. Ducky learns the problem, and the next check holds the start. **Check again**, on the card of the tool and below **Provider** in a form, forgets it and reads the list.
- `OpenedTerminal` means that an agent started where Ducky cannot read it. The record stays `uncertain` with `terminal`, so the start is never repeated, and its task says where to look. It takes no place.
- A tool without a plugin in the harness gets Ducky's instructions, so no use is refused for a tool.
- A tool that is not Claude or Codex, or a model with a longer name, raises the format of the database to 35, because an older release cannot read it.

## The harness

Four uses have a method: `auto`, `architect`, `challenger` and `perf-improver`. `own-writer` uses the one of `auto`. The harness of a project says if they start with Ducky's instructions, in `shared/methods/` and `shared/performance.ts`, or with a skill of a plugin that the owner chose.

- `harnessOf` in `shared/harness.ts` is the only rule for which harness counts: the row of the project, the one of its team, the one of `my-team`, then Ducky's instructions. The server gives it its tables with `setHarnesses`, and the page its snapshot. `chosenIn` gives the skill of one use with one tool.
- No request and no launch has the harness, because an older release refuses a field that it does not know. The prompt is the only record: `skillIn` reads the skill from its first word. So a step that was approved keeps its skill after a change of the harness.
- `/api/harness/check` answers the form, but each start checks again. `lacksSkills` in `server/elsewhere.ts` checks the skill of the prompt, on this computer too.
- A start without a click waits in `missingFor` in `server/slots.ts`, the one place of this wait. Its state has `queue.tool.plugin`. Never put the plugin in `queue.tool.account`, which says that the account itself is missing.
- A planned start has `compared`: its prompt is compared with the one of now. If the harness changed, it does not wait for the old plugin. The comparison stops it and asks the owner.
- What starts as it was approved, such as a step of a workflow or the builder of a design, has `kept`. Its reason does not say to change the harness, because that does nothing for it.
- An error or a slow answer never gives a card, because nothing says that the plugin is missing. A manifest that Ducky cannot understand gives one, and nothing starts.
- `server/computers/skills.ts` reads the plugins of Claude Code, and `server/computers/codex-plugins.ts` those of Codex. Both only read files. `npm run plugins` tries them with the real accounts of a computer, writes nothing, and prints only **found**, **missing** or **not checked**. Run it on each computer after a change there.
- `server/storage/harnesses.ts` makes the table at the first start, and gives an installation that was used before the plugin that it always had. An older release ignores the table.
