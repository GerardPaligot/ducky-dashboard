# The end of a task without a pull request

An investigation, a design in the task or an answer has no commit, so no merge completes its task. The agent says itself how it ended, the Chief of Staff checks the result, and Ducky completes the task or asks the owner.

`shared/completions.ts` has the texts, the states and what the owner can choose. `shared/schema/completions.ts` has the shapes, `server/completions.ts` the engine, and `server/sources/closings.ts` what GitHub is asked. There is no second engine: `tick` in `server/workflows.ts` calls it, and a check is a message in the [conversation of the task](talks.md), with its places, its queue and its limits.

1. `endsItself` says which launches get the question. `writesNoCode` says that the work itself is the answer. An agent that writes code only answers when nothing has to change, and its workflow goes on without an answer. `leftNothing` asks Git before the check. If there is work in its worktree, the record is `over` and the workflow continues. The workflow stays until the task is completed, because the agent can still find something to change. If the owner stops the workflow, the check stops too.
2. `giveEnd` adds a record to the table `completions` just before the start, and puts a key in the prompt. The ID is the one of the launch. The record is a list of events, and `completionState` finds the state from the last one, so nothing else is stored. A record without an event says nothing yet, and the pages do not get it.
3. `POST /api/end` takes one answer, only while the agent works. `finished` has the result, and `ask` a question with one of the [reasons to ask](workflows.md#the-final-check). An agent that ends without an answer is `silent`, and needs the owner.
4. `endOf` tells the [plans](roadmaps.md) and the [planned agents](plans.md) if an agent finished. Only `finished` lets a step start that waits for its end. The task can still be open then. An agent that writes code counts only after `leftNothing`.
5. `finished` leads to `checking`. This event has the ID of the message and the `digest` of the task, before anything is asked. `POST /api/judge` takes one answer with its own key: `complete`, `back`, `keep` or `ask`. After two `back` for a task, the next one asks the owner. A check without an answer is asked once more.
6. `whyBusy` keeps the task open while something else is planned or works on it. It is `hold.busy`, and the page says **Kept open** with the reason. An agent that Ducky cannot check, because its tool does not answer, counts as at work.
7. `complete` needs the owner in the cases of `whyYours`: an Asana task, a project where the owner merges, a public repository, or a result that `leakOf` refuses. The choice **Who merges?** is the only setting. An answer from before that choice completes nothing.
8. `close` writes to GitHub, at most one comment and the end of the issue:
   - It reads the issue without a cache. A closed issue ends here. One that somebody opened again asks the owner. If the text changed since the check, there is another check.
   - `closing` is stored before the first write. The comment has the mark of the record and one of its text, so `readIssueComments` finds it after a lost answer or a restart, and the same text is never written twice. A newer result is another text, so it gets its own comment. A comment that the agent wrote itself counts too, if it is from the account of the owner and the owner adds nothing.
   - It does not start while the planned starts are off, while Ducky restarts for an update, or if the look at the task is older than a minute.
   - Each new try goes through `whyBusy` and `whyYours` again, unless the owner decided.
   - After an hour without success, the owner is asked.
9. The owner answers with `POST /api/completions`. `at` is the time of the last event that the page showed, so a click never answers something newer. `send` goes to the same agent, as the use `block-fixer`. `stop` and `resume` are events too.
10. `open` gives two groups. Only `moves` need the list of the agents. For `rest`, `look` asks every five minutes if somebody completed the task on its own page, and looks if another agent began it again. Then the event is `over`.
11. `showCompletions` adds the tasks whose agent ended before this rule, as `unread`. They have no record until the owner decides.
12. After a [restore](updates.md), `takeCompletions` in `server/storage/starts.ts` keeps what the replaced database knows. Every record of the copy that is not over has `restored`, and nothing moves until the owner resumes it. An agent that still worked can answer, and its answer waits for the owner.
13. The database gets the format 22 (`endings` in `server/storage/format.ts`) only once it holds something that an older release cannot read.

On the page, a result is a card and a path of its own in [the screen of a task](task-screen.md), and a kind of `queue`. `endedAs` makes it speak for its agent. `browser/components/ResultCard.tsx` has the card and the history in **Decisions**.

**Known limits**

- The key is not a sandbox. The agent runs with the rights of the owner, and only its prompt says that it must not close the issue itself.
- `leakOf` finds secrets, paths of this Mac and titles of Asana tasks. It cannot find the content of an Asana task that is written in other words. The prompt forbids it.
