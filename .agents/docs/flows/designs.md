# A design

A task can start with a design. A bot writes it, the owner or the Chief of Staff approves it, and only then does the builder start. The trigger `design` of a [workflow](workflows.md) makes it the first step of each task, and `designerAt` in `shared/workflows-bots.ts` says which bot writes it. `designs` in `shared/designs.ts` says which use writes designs. That file also holds its method, the method of the teammate who challenges a design, the default format, what the builder is told and the labels. No other file names the use in a rule.

1. `DesignStep` in the form of [a launch](launch.md) holds the switch, the designer and the direction. The switch starts as the workflow says, and `undesigned` of the launch keeps why a task has none. The page sends one `POST /api/designs` of type `start`, with two launches: `request` for the designer and `build` for the builder and its next steps. The owner saw all the prompts. A [planned start](plans.md) and a [step of a plan](roadmaps.md) hold the first one in `designer` of the second one, and `start` of `server/designs.ts` starts both kinds. `firstOf` in `shared/launch.ts` gives the launch that proves such a start.
2. `server/designs.ts` first checks the launch of the builder without starting it, so a refusal comes before any work. `nameSpec` in `server/specs.ts` chooses a name that the project does not use in `specs`. `hideSpec` makes Git ignore it in the local exclude file, before the designer writes. If the project got its own files in `specs` since an earlier design, `narrowRules` first makes the rule cover only the files of designs. The prompts have the blank `fileBlank` until then, and the server fills it.
3. The designer gets a new worktree, with the branch of the launch ID of the builder. The table `designs` gets the record together with the ID of the launch. The record holds `build` and the bots as they were. A new design of a task ends the open one.
4. The state is never stored. Each refresh finds it again from the agent and the file. `working` also covers a tool that does not answer, and a message that Ducky sent to the designer. `review` has the version, which is the hash of the text. `missing` means that the designer ended without a file that `readSpec` accepts. That function reads one file up to 64 KB and follows no link. Both states have `failed` when the run of the designer failed, and the news is then `agent-failed`. If the Chief of Staff can answer, `lookWithBlocks` keeps the state `working` until Ducky read the last words of the designer, with `looked` while the Chief of Staff looks. `asks` on `missing` means that a question is for the owner. See [A blocked agent](unblock.md#the-design).
5. A design speaks for its designer in the lists and the notifications (`speaksFor`), except for a question. What the agent does after the decision is other work. An open design also hides the earlier workflow of the task. `server/cleanup-list.ts` keeps its worktree, also when the file changed after the approval, because Git and the copy do not have that text.
6. `useFile` in `browser/components/DesignReview.tsx` keeps the text on screen when the file changes, and turns the approval off until the owner looks at the new one. When the owner comes back to the window, it shows the latest text at once. The text reaches the page only through `GET /api/designs/:id`, never through the snapshot.
7. `approve` carries the version on screen. The server saves the decision with its copy of the text, then starts `build` in the same worktree with fresh answers. It reads the file again just before the ID is reserved. `findDesigned` in `server/worktrees.ts` wants the branch, no commit, no other change and no other agent. `skip` does the same with a prompt that names no design and has the `direction` of the owner. The start checks that it fits.
8. The launch record of the builder is the proof of the decision. `decisionOn` in `server/decisions.ts` ignores an approval without it, so a crash in between leaves the design open. One change of a task runs at a time, and a second click gets the same answer.
9. After the approval, the copy stays in the table. If the file differs, the state has `changed`. Another `approve` waits until the designer is done, then only replaces the copy, and no agent hears of it. `approved` of the detail is the last copy of the task, also from an earlier design.
10. `challenge` starts a teammate with the use of `challengerJob` in the same worktree. Its prompt has the version on screen, and the blank `opinionBlank`. `nameOpinion` chooses a file beside the design that nothing uses, and `hideSpec` hides it before the start. `opinions` of the record holds every one, because their files stay in the worktree. Only the last one is shown. `hear` in `server/designs-look.ts` finds its state again at each refresh, until the builder starts. Its text reaches the page once the teammate ended. While it works, `whyBlocked` refuses the builder, and `needsReview` is false, so the owner hears again when it ends. `speaksFor` covers the teammate too.
11. `send` gives the opinion to the designer as a normal message of `server/launch.ts`. `opinionMessage` builds it, and the server refuses another text or another version of the opinion. The record keeps the launch ID of the message, which counts only once that launch is known.
12. A reviewer with the use of `reviewsArchitecture` in `shared/architecture.ts` or `reviewsInterface` in `shared/testing.ts` gets the approved copy. The prompt cannot hold it, its worktree can be gone, and no agent may read the database of Ducky. So `giveDesign` in `server/approved.ts` puts the text in the Git store of the project, where no branch leads to it. The blank `approvedBlank` of the prompt becomes the command that prints it. The design is the one whose builder has the branch of the pull request. For the architecture only, `approved` of the launch record names it, with `unread` if Git could not keep the text. The page of the task then says that the design was not checked.

## The two parts

`defaultFormat` asks for a part for who approves, then for one under the heading `Steps for the builder`. `partsOf` cuts a text there. `countWords` counts the first part only. A format of the owner is never changed: `hasSteps` lets its form say that it has no second part, and `withSteps` adds it after a click. The builder gets the whole file.

## The method of the builder

A builder whose use is `auto` or `perf-improver` starts with the [harness](launch.md#the-harness) of its project, with or without a design. A skill can have its own steps for a design, for several versions and for other agents, so `designFirst` in `shared/designs.ts` takes the name of the skill and says that the rules of the design come first. A new version of the design is a message to the same agent, without the skill.

A planned start or a step that was approved before this rule has a prompt without the skill. `olderForms` in `server/launch-prompt.ts` makes the older prompts again, and accepts two: the one from before [the project came first](project-first.md), with `asBefore`, and the same without the skill, with `withoutSkill` of `shared/launch-methods.ts`. It still sees every other change. A design that was open then keeps this prompt too, so its builder starts without the skill. A start without a design gets today's prompt.

## Without a click

`server/approvals.ts` runs each minute, after the planned starts and before the workflows. `nextOf` in `shared/approval.ts` says what a text needs next: the owner, the Chief of Staff, a message to the designer, or the builder. That file also has the limits and the prompt of the check.

1. `approverOf` in `shared/workflows-deciders.ts` says who approves in a project, and why. Without a row in the table `approving`, it is the Chief of Staff of the project if there is one. The choice of the owner is apart from the workflow, as for [a merge](merge.md#without-a-click), so a copy of the workflow never takes it along.
2. The check is a message in the [conversation of the task](talks.md). Its key opens only `GET` and `POST /api/design-check`, for one check of one version. `server/design-checks.ts` answers it. A new version, a decision of the owner, or another approver ends the key.
3. `checks` of the design has each version that was read, with its answer. An answer about an older version counts for nothing. After `changeLimit` changes, only an approval or a question is accepted. `asked` says why the owner decides after a failure.
4. An approval calls the same `approve` as the click of the owner, with the version that was read. Both run in one queue for each task, and the launch record of the builder is still the only proof.
5. The starts and the messages go through `start` of `server/workflows-starts.ts`, so the [limits](workflows.md#the-limits), the account and the pause hold them back too. `hold` says for what. A pause of the code or of the tasks of the project holds the whole design, and its time does not count as one in which a start fails.

A design from before this rule has no `checks`. Only the owner decides about it.

The owner can also decide first. [When the owner does not answer](unblock.md#when-the-owner-does-not-answer) says what happens after 4 hours, for an approval and for a question of the Chief of Staff. `leadsDesign` in `server/decisions.ts` says if it decides about a design now. A message to the designer removes `later`, so the next version is a new wait.

## A design that cannot work

The builder ends its turn with a line that begins with `cannotWork`. `whyStuck` finds it, and ignores a sentence that only quotes it. `server/returns.ts` holds the workflow of the task at its code meanwhile, so nothing asks for a pull request. When the tool cannot read the last answer, it holds it for ten minutes at most.

`returns` of the design has each time, at most `returnLimit`. The ID of the message to the designer is stored before it is sent, and so is `go`, the one to the builder. So a crash repeats none of them. The approved copy stays until the new version is approved. If the file changes before the builder gets an approved version, the new text needs its own approval. `stuck` of the shown design means that nobody changes it any more and that the owner answers the builder. The owner can do it in its tool, which leaves no launch, so `isSettled` reads the builder and `settled` ends the wait.

A step of a plan asks `holds` too. The end of a builder that cannot use its design is not the end of the step.

## Every wait, with its limit

| What waits or repeats                                           | Its limit                             | What comes after                        | Where                                                     |
| --------------------------------------------------------------- | ------------------------------------- | --------------------------------------- | --------------------------------------------------------- |
| The designer, or a second opinion                               | 4 hours of work                       | The design says that it needs the owner | `limited` in `server/designs-look.ts`                     |
| A tool that does not answer about the design                    | 4 hours since `hold.since`            | The same                                | The same                                                  |
| The Chief of Staff, who reads the design or a question about it | 4 hours of work                       | The owner decides                       | `read` in `server/approvals.ts`, `server/designs-look.ts` |
| A start or a message without a free place                       | 24 hours                              | The owner decides                       | `limited` in `server/approvals.ts`                        |
| Anything else that holds one back, such as Git                  | 4 hours, or 1 hour of errors in a row | The owner decides                       | The same, and `triesFor`                                  |
| The owner, who approves first                                   | 4 hours, or 15 minutes after a gap    | The Chief of Staff reads it             | `ownerFirst` in `server/approvals.ts`                     |
| A question of the Chief of Staff whose advice is a message      | The same, once for each task          | Ducky sends the advice                  | `adviseLate`, there                                       |
| Changes that the Chief of Staff asks for                        | 2                                     | It approves or asks the owner           | `changeLimit` in `shared/approval.ts`                     |
| A design that cannot work                                       | 2 returns                             | The owner answers the builder           | `returnLimit`, there                                      |

`hold.since` and `waits.since` say since when something holds the design back. Neither has one while the owner has to act, for a pause, for an account that waits for its reset, or for a [missing tool](launch.md#the-tool). The rules of the time are those of [a workflow](workflows.md#every-wait-and-repeat-with-its-limit). A design that needs the owner because of a time goes on by itself if its agent ends later.

## An older release

The first design with a use, a trigger or a launch of these rules raises the format of the database to 22. After a restore, `takeDesigns` in `server/storage/starts.ts` keeps the designs of the replaced database, and `takeApprovers` gives the approval back to the owner where they had it, or everywhere when nobody can read it.

`format` of a [bot](bots.md) is absent for the default one, so a better default reaches those bots. `formatExcess` in `shared/bots.ts` says before a save if the prompt could be too long.
