# The conversation of a task

Each task with a [final check](workflows.md#the-final-check), or whose [design](designs.md#without-a-click) the Chief of Staff approves, has one conversation with it, from its start to its merge. The checks, the [looks at a blocked agent](unblock.md) and the approvals of the design are messages in it. It is not a [conversation of the project](chat.md), and the two share no key and no rights.

`shared/talks.ts` has its texts, `shared/schema/talks.ts` its shapes, and `server/talks.ts` says which agent is the conversation of which task. `server/talking.ts` starts it and gives it messages, and `server/deeds.ts` has what it can read and do.

1. A row of the table `talks` is a conversation. `work` is the launch of the agent that writes the code, which is also the ID of the run. Of each `work`, only the last row counts. Its ID is the ID of its launch, whose use is `task-lead`, and only that record proves the start.
2. `first` starts it once the tool lists the agent that writes the code. Nothing waits for it. If the start fails, `failed` has the reason, and `ready` tries again when Ducky needs the conversation. `run.talks` says that the run began with this rule, so a task from before gets its conversation at its next check. A row without a launch and without `failed` waits for a place in the limits while its run is `waiting`. The page says it and offers no second one.
3. `ready` answers who gets the next message. Else it says what the workflow waits for: the conversation starts, somebody talks there, or it waits for a permission. It replaces a conversation that is gone, whose start was not confirmed, that never read a message, or where a check or a look failed without an answer. After any other turn that failed, the same conversation gets the next message, so what the owner said there stays. The new row has the reason in `after`. The check gets one more message then, and a look too. If the new conversation is lost before any message, `ready` stops and the owner decides, so a tool that never works does not start one agent after another.
4. A message is a launch with `existingAgentId`, of the use `final-checker`, `block-checker` or `design-checker`. So it has the gates, the limits and the queue of every start. `talkMessage` puts the rules of the conversation above the prompt of the check, which has all the facts, because the conversation can have lost what was said before. An earlier answer proves nothing, also its own.
5. `ended` on the record of a message says that Ducky saw its turn end. An answer to the check or to the look also ends it, because the owner can write before the turn ends. `settle` writes it at the end of each look at the workflows. What the agent does after that is for the owner, so it takes no place in the limits and is no work on the task. Without a workflow to follow, Ducky lists the agents only for a conversation whose last message did not end.
6. `mark` gives the agent `chat`, as for a conversation of a project, and `talk`. So the rules about work and attention leave it out. `withoutTalks` and `occupied` do the same for its worktree, which it only reads. Only a permission that it waits for is news.
7. The conversation is over when the run is dismissed: the pull request was merged, the owner stopped the workflow, or a newer run took its place. Before the builder of a design started, it is over when the design is stopped or when a newer design takes its task. Without a run after that, only GitHub knows of the merge. `merged` on the row remembers it for good. `wasMerged` asks for it at each request with the key and before the owner starts another conversation, and both are refused when GitHub does not answer. `noteMerged` takes it from what a refresh of the overview read, so the page says it too. The row stays, and the page shows the conversation until its worktree is removed.
8. After a restore, `takeTalks` keeps the conversations of the replaced database, because their agents are still there.

## What it can do

The key opens `GET /api/talk`, `GET /api/talk/answers/:agent` and `POST /api/talk`, on this Mac only. Every message brings a new key. The earlier ones work too, until the conversation is over or replaced. `talkKeys` has only their hashes.

- `GET` gives the state of the task: steps, agents, pull request, findings, checks and what was done there. `how` has the actions. It names each field, as `describe` in `server/leads.ts` does.
- `POST` takes one action. Each one calls what the button of the page calls, so the checks are the same: `send`, `check`, `again`, `resume` and `stop`. `answer` puts another answer in the place of the last one, only for the same commit, and starts no check. While the task is at its [design](designs.md), only `send` works, for a question of its designer. For a stopped workflow, `again` does more than `resume`: `again` on the run makes `unblock` send the agent that stopped one message to go on, also where Ducky starts nothing again by itself. It is gone with the message, once the step goes on, or once the task waits for the owner. A new action is a new right, and needs a decision of the owner.
- An `answer` has `talk`, and is never the click of the owner. Where Ducky merges, `whyOnlyYou` in `server/workflows.ts` first reads who wrote the task and the pull request, as [a merge](merge.md#without-a-click) says. With a text of somebody else, or when Ducky cannot tell, the owner confirms the merge on the page.
- `once` is a word of the agent for each action. The same word again in the same conversation changes nothing. Its successor can choose it again. The action is stored after it succeeded, and the page shows it in the history.
- `whyNot` refuses an action in a turn that Ducky began. `asker` of the tool gives the message that began the last turn, and every message of Ducky starts with the same words. When nobody can tell from it, Ducky refuses, and asks the owner to write again. When it cannot be read, Ducky refuses too, and names the buttons of the task, because a new message would change nothing.
- A key is also refused while its agent is at rest.

It cannot merge, approve the plan of a project, give a permission, change a setting or reach another task, because no action does it.

**Known limits**

- Ducky knows that the owner began the turn. It cannot know that the owner asked for this action. The history is there for that, and a merge has the rule above.
- The answer to a new check that the owner asked for there has no `talk`. It is merged as the answer of any other check.
- A message that another program sends with the command of the tool looks like one of the owner.
- Orca does not say which message began a turn. So Ducky also needs to have seen its own turn end, which can take a minute. After a text that Orca shows as `system`, the owner has to write again.
- The first turn asks for no answer. If the owner writes before Ducky saw it end, that turn of the owner still counts in the limits.
- With `PASEO_HOST`, the records are on another computer, so the conversation can only read. Its refusal names the buttons of the task.
- As for the other keys, it is not a sandbox. The agent runs with the rights of the owner, and only its prompt forbids the rest.
