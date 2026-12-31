# A big task in sub tasks

A task can become 2 to 5 sub tasks before anybody writes code. They exist only in Ducky: the task list of the project gets none of them. The page calls one a sub task, and the code calls it a part. `shared/schema/splits.ts` has the record, the limits and the requests. `shared/splits.ts` has the rules, and `shared/splitting.ts` what the two agents are told.

1. `RefineFirst` in the form of [a launch](launch.md) holds the switch. It is on from `refineFrom` criteria, unless the project is in the table `refining`, which lists where the suggestion is off. The choice of the owner wins. The criteria come from `criteriaOf` in `shared/criteria.ts`, and only a read of one task has them. When it is on, the page sends the launch of the form in `POST /api/splits` of type `start`. When it is off, the request is the one of a normal launch.
2. `server/splits-start.ts` checks that launch without starting it, then saves the split. `build` keeps the launch of the whole task.
3. The state goes `research`, `questions`, `splitting`, `proposed`, `running`, `ending`, `over`. `failed` waits for the owner, and `whole` for the start of the whole task. The questions are left out when the Assistant has none. Without parts, `proposed` has `whyWhole`: the owner still starts the task with a click.
4. The Assistant and the Architect each have a key for `GET` and `POST /api/split`, and for nothing else. It counts only for the current launch, while the split waits for it. `problemsOf` names everything that is wrong with a proposal at once, such as a criterion that no part covers. The same answer again gives 200.
5. `POST /api/splits` has the clicks of the page. `server/splits-change.ts` says what each one makes of the parts. Every click has the version that the owner saw. A move, a join or a removal calculates `after` again (`afterOf`), and takes `alongside` away from two parts that are not neighbours any more.
6. `saveParts` in `server/splits-prepare.ts` is the only place that writes the text of a part. The text has the goals of the others, so each part that did not start gets a new launch and a new text. Its agent, its reviewers and its designer all get this text.

## The start and the end of a part

`server/walks.ts` gives the planner a plan of a lead and a split in the same form (`Walk`), so the [starts of a plan](roadmaps.md) also start the parts: the same limits, the same wait for a merge, and the same proof in the launch record. The digest of the task is checked just before a part starts. If it changed, `changed` holds the next starts until `goOn`.

A part is a work that Ducky holds, with `parent`, as in [a project without a list](alone.md). `isPart` in `shared/state/splits.ts` keeps it out of the lists, because the screen of its task has it. Its pull request names the whole task and never closes it. Its agent must not close it either.

- With a pull request, also one that only its workflow knows, a part is done with its merge. `followPart` looks for it first, because the merge also ends the work in Ducky, and the next start has to have it.
- Without a change, its result asks the owner. **Done** makes the part done, and nothing else is closed.
- `leave` goes on without it. It is refused while the agent of the part starts. `stop` ends the workflow of the parts at work, also of one whose agent started during the stop. Their pull requests stay open.

After the last part, `server/splits-end.ts` writes one completion for the whole task, with the numbers of the pull requests and the criteria that no part had. The [check of a result](completions.md) decides about it. If something is missing, it asks the owner, and never sends an agent.

`openSplitTasks` and `openTaskOf` in `shared/splits.ts` are ready for a limit of open tasks, where the parts that follow each other count as one. Nothing uses them yet. A restore keeps the split of the copy or the later one, with every launch, so nothing starts twice.

## The tests

`server/splits.fixture.ts` has a project with both bots. Each `server/splits-….test.ts` is about one part of the flow. `proofs/splits.mjs` drives the page in the demo. `evals/splits.mjs` gives both prompts to real agents, once with a big task and once with a small one. Run it by hand after a change of `shared/splitting.ts`.
