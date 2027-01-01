# The bots with a job of the owner

The owner writes what a bot does and when it starts. The Chief of Staff only says which sentences fit what happened. Ducky checks the answer and starts the bot.

| File                                      | What it has                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `shared/schema/own-bots.ts`, `own-job.ts` | The shapes: the job, an event, a question, a start and the requests                                                      |
| `shared/own-bots.ts`                      | `isOwnBot`, the only place that says which bots these are. `rightsOf`, the only one that chooses the use. `whyNotStart`  |
| `shared/own-prompts.ts`                   | Every text for an agent: the question, the rules of the two uses, and the text of the work                               |
| `server/own-events.ts`                    | `noteEvents`, the only writer of events                                                                                  |
| `server/own-question.ts`                  | The question and its answer, and **Try it**                                                                              |
| `server/own-starts.ts`                    | `addStarts`, the only function that saves a start, for an answer and for a click. Then `prepare` until it can be planned |
| `server/own-skills.ts`                    | The skills of a project                                                                                                  |
| `server/storage/own-bots.ts`              | The tables. One connection, so an answer and its starts are saved together                                               |
| `shared/state/own-bots.ts`                | The words of the page and of **Needs you**                                                                               |

## From an event to a start

1. Each check, `noteEvents` compares the project with `eventStates`. A changed state gives one event, in the same transaction. The first look at a source gives none, and a source with an error changes nothing.
   - It reads no list. The tasks, pull requests and default branch of a project are whole only while its page is open (`openNews`). The tasks at work and the review requests say only how what they hold changed: they mark no first look, and nothing absent from them is gone. `met` marks a subject that only they showed, so the first full list can still call it new.
2. `ownQuestions.tick` takes the events after the cursor of the project, at most once in 10 minutes. It leaves out those that a bot led to or used already. Without a bot left, it asks nobody.
3. The question starts as one agent without a click, with the use `start-chooser` and the bot of `chiefOf`. Its key opens only `POST /api/own-bots/agent`. After 5 minutes without an answer, Ducky asks once more.
4. `receive` refuses a wrong answer with each problem. A right one saves the starts through `addStarts`, which also asks `whyNotStart`. A yes that Ducky refused is in `no` of the answer, with the reason of Ducky.
5. A start is `asks`, or `held` until `prepare` gives it a launch. It is then `planned`, and `server/starts.ts` gives it to the planner like a step of a plan. The planner checks the places, the accounts and the switch. There is no second loop.

## The events of the scripts

`noteEvents` also notes what `ducky event` saved, with the kind `script`: its type in `script` and in `title`, and the first 200 characters of its text in `detail`. An event has the time of the script, so an old one starts nothing.

- The subject `scripts` of `eventStates` is the cursor. Its state is the last event that was noted, and it is saved in the same transaction. So each event is noted once, also after a restart. One that Ducky only counted has no number, so it is not noted.
- It is about no task and no pull request, so only a bot for the whole project can start for it.
- Its text is from a stranger. Only the question quotes it, as data. `addStarts` asks the owner when it led to a start of a bot that changes code.

## Rules

- **The task of a launch is always new written work**, with `about` for the real one. The real task in `taskId` would be built and closed in place of the job. `sources` has the tasks of its events, and `fork` says that a pull request from a fork led to it. `server/outside.ts` follows all of them, so a text from outside still needs its confirmation, and only the owner merges the result.
- `taskId` is saved in the start before the work itself, so an event about this work always finds its start and its causes.
- **Causes** stop the loops: an event has the bots that led to it, through its run, its pull request or its work. None of them starts for it. Nothing says which merge repaired the default branch, so `main-repaired` has the bots of each merge since it broke. An issue that an agent wrote with the account of the owner has no cause, and neither has an event of a script, because Ducky does not know who ran it. Then only the limit of the day helps.
- The bot of a launch has empty `instructions`, because the text of the work has the job.
- A launch with one of the two uses is refused without `planning.own`, so no form can start one.
- The kinds of `Entry` have `Own` for a start that asks, or that nobody confirmed. It has no notification.

## An older release

The kind and the three uses raise the format of the database to 39. A restore of an older copy keeps the tables of now, except `ownDefaults`, so no event starts a bot twice. The numbers of both kinds of events go on, because a cursor can be there.
