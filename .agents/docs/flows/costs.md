# Costs

What a task or a project costs, from the records that Claude and Codex keep on the computer of the agent. While [another computer](computers.md) does not answer, its new costs are unknown, never 0. Another tool has no reader, so its cost is unknown. `shared/prices.ts` holds the prices of the API, with their date and page.

## From a record to an amount

1. The adapter of each tool says where the conversations of an agent are (`records` in `services/paseo/at.ts` and `services/orca/at.ts`). Orca has them in its `agent-session-domain.db`, Paseo in the files of its `agents` folder. Neither format is public.
2. `server/records.ts` finds the files, with one search and one format for each tool, and reads each one from where it stopped, only up to its last whole line. It parses only the lines that have a marker, such as `"type":"assistant"`. A file that is smaller than before is read again from its start.
3. `server/storage/costs.ts` keeps one row for each message, by its ID. A message that is written or read again only raises its numbers, so nothing counts twice. The rows stay when the file, the agent or the worktree is gone.
4. `server/costs.ts` decides for whom it was, and adds it up at each request. The amount is never stored, so a price that is added later also applies to older messages. The sums of an agent stay in memory until it uses more, it has a new compaction, Ducky learns or no longer knows all its compactions, or Ducky sends it something, because a refresh must not add up every message again.

`observe` reads the records of every agent each minute, in the background. A request for a cost first reads the agents that it is about. Reads of the same file follow each other, so the second one reads only what is new.

## The largest context and the compactions

- **The largest context** of an agent is the most tokens that one of its requests sent, with what it read from the cache and wrote in it. It comes from `costMessages`, so it is also known for older agents.
- **A compaction** is a line `compact_boundary` of Claude Code, or `compacted` of Codex. Codex also writes an event `context_compacted` about the same one, which does not count. `costCompactions` has one row for each, with only its ID, its agent and its time.
- **A helper agent** has a context of its own, so its messages and its compactions change neither number. This is also true for an agent that another one started in its tool.
- **They are known or not.** `costContexts` has the agents whose compactions are all known: each of their files was read since its start by a Ducky that counts them, in the known format. A state without `compactions` in `costFiles` is from an older Ducky, so that file is read once more. For a record that is gone, the number stays unknown.
- `contextOf` in `shared/costs.ts` gives both numbers of an agent, and `periodOf` the median and the average of the agents of a bot. An unknown number is absent, never 0, and is left out.
- These are two tables, and not columns of an older one, because an older Ducky has to write in that one after a rollback.

## Whose cost it is

- Ducky sends a launch or a message to an agent, and what the agent uses belongs to the last one before it. So an agent of two tasks counts once. What it did before the first one counts only if Ducky started it.
- The task is the one of the launch, else of its workflow, else of its pull request, else of what the agent got before.
- An agent that another one started counts in the line of that one, until Ducky sends it something itself.
- A conversation of the project is in no task. One that the owner linked counts from the moment when Ducky saw the link. `costChats` has a row for each change of its project or teammate, and one without a project when it is unlinked.

## The periods

`periodOf` in `shared/costs.ts` has the numbers of the last 7, 30 and 90 days, and of everything. `before` has the bots and the merged tasks of as many days before. `times` counts the launches, messages and conversations of a bot that used something. The message that asks for a pull request goes on with its launch.

## Merged tasks

`mergedTasks` has the time of the last merge of each task. `follow` fills it from the news of `observe` and the final checks. GitHub no longer lists a merged pull request, so `costPulls` keeps the tasks that each one had while it was open. The task of its agent counts only without another link, and only if there is one: the same agent can have worked for others. A completed task from before, or whose merge Ducky missed, gets the time of its last message when it has a pull request.

This is when Ducky noticed the merge. For a project, `mergesOf` in `server/merge-days.ts` takes the time of the code service from `landedPulls` instead, when a pull request of the task is there. The periods and the chart of the project use that time, and the table does not change.

`designs` of a period has the same tasks in two groups: those whose builder started from an approved [design](designs.md), and the others. `designNote` in `shared/costs.ts` says when it is too early to compare them.

## What is not known

- An agent without one message is **Unknown**, and its total is `partial`. This is also the answer when a format changed, when a file was removed before Ducky read it, or when the tool forgot the agent. Orca forgets one when its worktree is removed.
- An agent of a tool that does not answer is `partial`, because it can have used more since. One that its tool no longer lists is not: `tool` in `costAgents` is then null. So an adapter must answer `unread` for an agent that it knows and cannot locate, and never leave it out.
- An agent of a tool without an entry in `server/records.ts` has `unknown` files. It is `partial`, but it is not in what `readLaunches` still waits for, because no later read can help. Otherwise the worktree of a test on known bugs would never be removed. An adapter gives its row also without a conversation that it knows how to name.
- Codex notes the speed of its requests. Another one than the standard speed has another price, so it has no amount.
- A project leaves out the tasks of which nothing is known. A bot of which nothing is known stays, without an amount, because it worked. The total is then `partial`.
- `paseo provider diagnostic` can leave a process behind. So `records` asks a provider once, and one that failed again only after an hour.
- Only the numbers, the model, the time and the IDs of a record leave `server/records.ts`. Never log a line or a path of a record.
