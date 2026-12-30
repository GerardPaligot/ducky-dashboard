# The end of a task without a pull request

An investigation, a design in the task or an answer has no commit, so no merge completes its task. The agent says itself how it ended, the Chief of Staff checks the result, and Ducky completes the task or asks the owner.

`shared/completions.ts` has the texts, the states and what the owner can choose. `shared/schema/completions.ts` has the shapes, `server/completions.ts` the engine, and `services/github/closings.ts` what GitHub is asked. There is no second engine: `tick` in `server/workflows.ts` calls it, and a check is a message in the [conversation of the task](talks.md), with its places, its queue and its limits.

1. `endsItself` says which launches get the question. `writesNoCode` says that the work itself is the answer. An agent that writes code only answers when nothing has to change, and its workflow goes on without an answer. `leftNothing` asks Git before the check. If there is work in its worktree, the record is `over` and the workflow continues. The workflow stays until the task is completed, because the agent can still find something to change. If the owner stops the workflow, the check stops too.
2. `giveEnd` adds a record to the table `completions` just before the start, and puts a key in the prompt. The ID is the one of the launch. The record is a list of events, and `completionState` finds the state from the last one, so nothing else is stored. A record without an event says nothing yet, and the pages do not get it.
3. `POST /api/end` takes one answer, only while the agent works. `finished` has the result, and `ask` a question with one of the [reasons to ask](workflows.md#the-final-check). `comment` can only be a comment on the same issue. After a question, the owner can answer in the conversation of the agent. `wasAnswered` compares what the tools listed last, notes `answered`, and the agent can answer again. An agent that ends without an answer is `silent`, and needs the owner.
4. `endOf` tells the [plans](roadmaps.md) and the [planned agents](plans.md) if an agent finished. `finished` lets a step start that waits for its end. For an agent that writes code and gave no answer, `endOf` is undefined. Its pull request then counts, for a step and for a planned agent. The task can still be open then. An agent that writes code counts only after `leftNothing`.
5. `finished` leads to `checking`. This event has the ID of the message and the `digest` of the task, before anything is asked. `POST /api/judge` takes one answer with its own key: `complete`, `back`, `keep` or `ask`. After two `back` for a task, the next one asks the owner. A check without an answer is asked once more.
6. `whyBusy` keeps the task open while something else is planned or works on it. It is `hold.busy`, and the page says **Kept open** with the reason. An agent that Ducky cannot check, because its tool does not answer, counts as at work. A [design](designs.md) that nobody decided about counts too. It looks at the open pull requests of everybody, and it also holds a click of the owner.
7. `complete` needs the owner in the cases of `whyYours`: an Asana task, a project where the owner merges, a public repository, a result that `leakOf` refuses, or one where `callsOut` finds a mention or a command. The choice **Who merges?** is the only setting. An answer from before that choice completes nothing.
8. `close` writes to GitHub, at most one comment and the end of the issue:
   - It reads the issue without a cache. A closed issue ends here. One that somebody opened again asks the owner after a first try (`closing`). Without a click of the owner, it also asks when the issue was not yet open again at the check (`reopened` on `checking`). If the text changed since the check, there is another check. After a click, the owner is asked instead, and `digest` on `asked` is the text that they then read.
   - `closing` is stored before the first write. The comment has the mark of the record and one of its text, so `readTaskComments` finds it after a lost answer or a restart, and the same text is never written twice. A newer result is another text, so it gets its own comment. A comment that the agent wrote itself counts too, if it is from the account of the owner and the owner adds nothing.
   - It does not start while the planned starts are off, while Ducky restarts for an update, or if the look at the task is older than a minute.
   - Each new try goes through `whyBusy` again, and through `whyYours` unless the owner decided.
   - `unwritten` on `asked` says that the comment which the agent names is not there. After an empty click, the owner hears it once, and the field then has the result. Without a click, `close` writes the result itself, but it asks first if `callsOut` finds something, because `whyYours` does not look at a result that its agent already wrote.
   - After an hour without success, the owner is asked.
9. The owner answers with `POST /api/completions`. `at` is the time of the last event that the page showed, so a click never answers something newer. `send` goes to the same agent, as the use `block-fixer`. `stop` and `resume` are events too.
10. `open` gives two groups. Only `moves` need the list of the agents. An agent that was at work in the last list is in neither group, so it costs no list. For `rest`, `look` checks every five minutes if somebody completed the task on its own page, first in the lists that the pages share, and looks if another agent began it again. Then the event is `over`.
11. `showCompletions` adds the tasks whose agent ended before this rule, as `unread`. They have no record until the owner decides. A task that ended has only the start of its long texts there (`cut`), for 90 days. `GET /api/completions` has the whole ones, and **Decisions** asks for them when it opens.
12. After a [restore](updates.md), `takeCompletions` in `server/storage/starts.ts` keeps what the replaced database knows. Every record of the copy that is not over has `restored`, and nothing moves until the owner resumes it. An agent that still worked can answer, and its answer waits for the owner.
13. The database gets the format 24 (`endings` in `server/storage/format.ts`) only once it holds something that an older release cannot read.

On the page, a result is a card and a path of its own in [the screen of a task](task-screen.md), and a kind of `queue`. `endedAs` makes it speak for its agent. `browser/components/ResultCard.tsx` has the card and the history in **Decisions**.

**Every wait, with its limit**

| What waits or repeats                                     | Its limit       | What comes after                      | Where                                  |
| --------------------------------------------------------- | --------------- | ------------------------------------- | -------------------------------------- |
| The check of the Chief of Staff                           | 4 hours of work | `asked`                               | `isLate` in `server/completions.ts`    |
| The agent after a message, or after an answer in its tool | 4 hours of work | `silent`, and its result still counts | The same                               |
| A check or a message without a free place                 | 24 hours        | `asked`                               | `hold`, there                          |
| Anything else that holds one back, such as a service      | 4 hours         | `asked`                               | The same                               |
| A completion that the service does not accept             | 1 hour          | `asked`                               | `triesFor`, there                      |
| Results that the check sends back                         | 2               | `asked`                               | `backLimit` in `shared/completions.ts` |
| Checks in a row, because the text of the task changes     | 6               | `asked`                               | `judgeLimit`, there                    |

`hold.since` has no value while the owner has to act, for a pause, and while other work on the task that has limits of its own keeps it open. An agent without a workflow has none, so the result asks the owner after 4 hours of its work. The first turn of the agent has the 14 days of [a workflow](workflows.md#every-wait-and-repeat-with-its-limit), or the 4 hours of [a step](roadmaps.md#the-run).

**Known limits**

- The key is not a sandbox. The agent runs with the rights of the owner, and only its prompt says that it must not close the issue itself.
- `leakOf` finds secrets, paths of this Mac and titles of Asana tasks. It cannot find the content of an Asana task that is written in other words. The prompt forbids it.
