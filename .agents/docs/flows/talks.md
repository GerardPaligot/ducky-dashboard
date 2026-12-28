# The conversation of a task

Each task with a [final check](workflows.md#the-final-check) has one conversation with the Chief of Staff, from its start to its merge. The checks and the [looks at a blocked agent](unblock.md) are messages in it. It is not a [conversation of the project](chat.md), and the two share no key and no rights.

`shared/talks.ts` has its texts, `shared/schema/talks.ts` its shapes, and `server/talks.ts` says which agent is the conversation of which task. `server/talking.ts` starts it and gives it messages, and `server/deeds.ts` has what it can read and do.

1. A row of the table `talks` is a conversation. `work` is the launch of the agent that writes the code, which is also the ID of the run. Of each `work`, only the last row counts. Its ID is the ID of its launch, whose use is `task-lead`, and only that record proves the start.
2. `first` starts it once the tool lists the agent that writes the code. Nothing waits for it. If the start fails, `failed` has the reason, and `ready` tries again when Ducky needs the conversation. `run.talks` says that the run began with this rule, so a task from before gets its conversation at its next check.
3. `ready` answers who gets the next message. Else it says what the workflow waits for: the conversation starts, somebody talks there, or it waits for a permission. It replaces a conversation that is gone, whose start was not confirmed, that never read a message, or where a check or a look failed without an answer. After any other turn that failed, the same conversation gets the next message, so what the owner said there stays. The new row has the reason in `after`. The check gets one more message then, and a look too. If the new conversation is lost before any message, `ready` stops and the owner decides, so a tool that never works does not start one agent after another.
4. A message is a launch with `existingAgentId`, of the use `final-checker` or `block-checker`. So it has the gates, the limits and the queue of every start. `talkMessage` puts the rules of the conversation above the prompt of the check, which has all the facts, because the conversation can have lost what was said before. An earlier answer proves nothing, also its own.
5. `ended` on the record of a message says that Ducky saw its turn end. An answer to the check or to the look also ends it, because the owner can write before the turn ends. `settle` writes it at the end of each look at the workflows. What the agent does after that is for the owner, so it takes no place in the limits and is no work on the task.
6. `mark` gives the agent `chat`, as for a conversation of a project, and `talk`. So the rules about work and attention leave it out. `withoutTalks` and `occupied` do the same for its worktree, which it only reads. Only a permission that it waits for is news.
7. The conversation is over when the run is dismissed: the pull request was merged, the owner stopped the workflow, or a newer run took its place. Without a run, `find` in `server/deeds.ts` asks GitHub for the merge at each request, so the key ends there too. The page still shows such a conversation as open until other work starts on the task. The row stays, and the page shows the conversation until its worktree is removed.
8. After a restore, `takeTalks` keeps the conversations of the replaced database, because their agents are still there.

## What it can do

The key opens `GET /api/talk`, `GET /api/talk/answers/:agent` and `POST /api/talk`, on this Mac only. Every message brings a new key. The earlier ones work too, until the conversation is over or replaced. `talkKeys` has only their hashes.

- `GET` gives the state of the task: steps, agents, pull request, findings, checks and what was done there. `how` has the actions. It names each field, as `describe` in `server/leads.ts` does.
- `POST` takes one action. Each one calls what the button of the page calls, so the checks are the same: `send`, `check`, `again`, `resume` and `stop`. `answer` puts another answer in the place of the last one, only for the same commit, and starts no check. A new action is a new right, and needs a decision of the owner.
- `once` is a word of the agent for each action. The same word again changes nothing. The action is stored after it succeeded, and the page shows it in the history.
- `whyNot` refuses an action in a turn that Ducky began. `asker` of the tool gives the message that began the last turn, and every message of Ducky starts with the same words. When the tool cannot tell, Ducky refuses.
- A key is also refused while its agent is at rest.

It cannot merge, approve a plan, give a permission, change a setting or reach another task, because no action does it.

**Known limits**

- Ducky knows that the owner began the turn. It cannot know that the owner asked for this action. The history is there for that.
- A message that another program sends with the command of the tool looks like one of the owner.
- Orca does not say which message began a turn. So Ducky also needs to have seen its own turn end, which can take a minute. After a text that Orca shows as `system`, the owner has to write again.
- The first turn asks for no answer. If the owner writes before Ducky saw it end, that turn of the owner still counts in the limits.
- With `PASEO_HOST`, the records are on another computer, so the conversation can only read.
- As for the other keys, it is not a sandbox. The agent runs with the rights of the owner, and only its prompt forbids the rest.
