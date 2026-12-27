# A planned start

The waiting steps of an approved [plan of a Chief of Staff](roadmaps.md) start in the same way, from point 2 on.

1. `POST /api/plans` checks the request like a [launch](launch.md) and stores it with one condition in the table `plans`.
2. Every minute, before the snapshot of the watch, `server/plans.ts` checks each plan. The answer is wait, stop with a reason, or start. A source that fails means wait. Any other doubt means stop.
3. `completed` in each orchestrator says whether an agent ended its turn by itself. Paseo reports a stopped agent as finished, so `server/orchestrators/timeline.ts` looks for the metrics that Paseo adds only to a completed turn.
4. `fetchDefault` updates `origin/HEAD`. It can take minutes, and so can a new read of the task list. Ducky then reads the agents, the task and the condition again. The merge that the plan waited for must be in `origin/HEAD`.
5. The start is a normal launch with a `gate`. It checks the switch, the [limits](workflows.md#the-limits), the age of the last check and that the plan still exists. It runs just before the ID is reserved, with no wait in between, and again when Orca's turn comes.
6. The launch record is the only proof of a start. A plan with a confirmed record is deleted. With another record, or with an existing `ducky/` branch, it is `unconfirmed` and never starts again.
7. A plan that is ready but has no place waits in the same queue as the steps of the workflows. `queue` in its state says since when, and which limit holds it back.
8. Only the overview has the plans. `browser/lib/planned.ts` finds those of a task, and those that wait for an item, for the list, the panels, the form and the confirmation of a merge. A plan for a pull request also stores the tasks of that pull request, because one that closed is in no list any more. A plan is hidden once the page shows the agent that it became, so it is never there twice. `stepsOf` adds the steps of the running [plans of a Chief of Staff](roadmaps.md) to a task, but not to what they wait for.
9. A database restore copies the records of the plans that started since, with their workflows. A plan that is gone since is stopped. The switch stays as it was in the replaced database. If that one cannot be read, Ducky turns the switch off, and `plansPauseReason` says why until the owner uses it.
