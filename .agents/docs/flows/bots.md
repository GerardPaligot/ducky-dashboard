# A bot

A bot is a name, a picture, a kind, a setup and instructions. `shared/schema/bots.ts` holds its shape.

A **kind** says who the bot is, and a **use** is one thing that it is asked to do. An Optimizer is a kind. "Review performance" and "Improve performance" are its uses.

- `kinds` in `shared/schema/kinds.ts` is the only table of both. For each kind it lists the uses on a task, on a pull request, and those that have a place of their own, such as a conversation or a step of a workflow. The first one is the most useful.
- `name` is the name of the kind, and `firstName` the one that its first bot gets. They are two things. A sentence that asks for a kind, such as "a Tester", uses `name`. No use, right or prompt depends on the name of a bot. Only two rules of [the teams](team.md) read it. `pairs` in `shared/team.ts` proposes which bot of a project is which one of a team, or of the earlier team and the new one. `relinked` in `shared/follow.ts` finds the bots of the first team again after an older release. `shared/bot-names.ts` finds the bots that still have the earlier first name, which was `name`, and gives them the new one when the owner asks. The table `keptNames` holds the places where the owner refused.
- A use is a `ProfileId` in `shared/schema/profiles.ts`, because launches and prompts already used that name. The launch, its record, a plan and a step keep the use, never the kind. So a bot that gets another kind changes nothing that started or that waits.
- The prompt and the rights come from the use. A rule never reads the kind to allow something. `botProblem` in `shared/bots.ts` only refuses a use that the kind does not have, which also stops a page from before an update.
- The place chooses the use: a button, a trigger, a design. Where several are left, `usesHere` and `mostUseful` in `browser/lib/uses.ts` choose which the form shows and selects.

Each use has a `review` property. It says if the use is a review, and if it can post its findings. A rule about reviews reads it, and does not name a use. These files hold the method of a use, which comes before the instructions of the bot:

- `shared/performance.ts`: the two uses that measure.
- `shared/testing.ts`: the two uses of the Tester, and what only they do. `test-checker` adds bugs to a temporary copy, to see if the tests of the change notice them. The agents that test, check the tests, simplify or look at a pull request run its code, so `refusesFork` there refuses a fork for the four. `safely` has the safety rules of those that start the product or run its tests, and `gapOf` the words of those whose review has a text about what they could not try or see. `services/github/findings.ts` finds that text by its 🤖. It also takes the [images of a change](screenshots.md).
- `shared/interface.ts`: the review of the interface, by the Designer. The code also says `designer` for the bot that writes the [technical design](designs.md) of a task, so this use is `interface-reviewer`. It gets the approved design, because this one can name a design of the screens. The launch does not keep it as compared, because only the review of the architecture shows this on the page. Ducky cannot know if the agent has a tool that opens a design, so the prompt says "if you have a tool". It is the longest prompt of a review, close to the limit in `promptLimit` with the longest instructions, so a new sentence needs another one to go.
- `shared/evaluations.ts`: the second use of the Challenger on a task, which [evaluates an idea](completions.md#the-evaluation-of-an-idea) before anybody builds it. It uses `safely` too.
- `shared/simplify.ts`: the simplification of a pull request, and of existing code.
- `shared/own-prompts.ts`: every text about a [job of the owner](own-bots.md).
- `shared/garden.ts`: the look of the [Gardener](garden.md) at the whole project. Ducky adds this method just before the start.
- `shared/documentation.ts`: the three uses of the Documenter.
- `shared/security.ts`: the three uses of the Guardian. The review ends its answer with the line "Older problems: none" or "some", because GitHub must not have a problem that is already in the default branch. `olderProblem` reads this line for the [label of the agent](progress.md). A public repository adds one rule: a comment does not say how to use the problem. Each finding of this review goes on a line of the diff, or on the closest one, because only an open comment holds back a [merge without a click](merge.md#without-a-click). The prompt of this review is close to the limit in `promptLimit` with the longest instructions, so a new sentence needs another one to go.
- `shared/architecture.ts`: the review of the Architect, with the comparison with the [design](designs.md). `shared/parts.ts` has its [parts](reviews.md#the-parts-of-the-architect) and their limits. Its prompt is close to the limit in `promptLimit` too.
- `shared/designs.ts`: the [design](designs.md). Only the kind that writes one has a `format`.
- `shared/chat.ts`: the rules of the [conversations of a project](chat.md), and the instructions of the first Assistant and of the [Chief of Staff](roadmaps.md).

1. A bot belongs to a checkout (`sourceId`), not to a Ducky project. Two projects of the same checkout share their bots. The bots of [a team](team.md) have the ID of the team there. A project that follows one has its own rows and IDs, so everything below is the same for them.
2. `useBotChoice` in `browser/components/BotChoice.tsx` copies the bot when the owner picks it. If the bot changes or goes away meanwhile, the form says so and waits. It never takes the new version by itself.
3. The launch carries the ID and the instructions of the bot, so the prompt can be rebuilt. `botProblem` in `shared/bots.ts` refuses a bot that changed since, its format included. The model, account and tool can differ, because the form lets the owner change them once.
4. A planned agent keeps what was approved. The server does not compare it with the bot again.
5. The launch record keeps only `botId`. `botOf` finds the name from it, so a new name is on older agents at once. Reusing an agent never changes whose it is.
6. A delete keeps the row, without its instructions, for the names of older agents.

`botSuggestions` holds the choices of the old saved configurations. They only fill a new bot. Ducky keeps the rows whose `side` is `second` for an older version, and does not read them. `adoptConfigurations` in `server/storage/bots.ts` moves them once, after a copy of the database next to it that ends with `.before-bots`.

Before format 14 of the database, a bot had one job. `giveKinds` in `server/storage/kinds.ts` gives each bot its kind, once, after a copy of the database that ends with `.before-kinds`. It keeps the old job in `was` for a bot that shares its kind now, or that only followed its instructions, and marks those that share a kind with `alike`. `mergedBots` in `shared/bots.ts` reads both. They are two questions, and the page shows each one until the owner answers it. `custom` is the use of these older starts. No bot has it any more, but a step of a plan that already waited for approval keeps it.
