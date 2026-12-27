# A bot

A bot is a name, a picture, one job, a setup and instructions. `shared/schema/bots.ts` holds its shape. In the code, a job is a `ProfileId`, because launches and prompts already used that name.

Each job in `shared/schema/profiles.ts` has a `review` property. It says if the job is a review, and if it can post its findings. A rule about reviews reads it, and does not name a job. `shared/performance.ts` holds the method of the two performance jobs, which comes before the instructions of the bot. `shared/testing.ts` does the same for the job that tests a pull request. It also holds what only this job does. `shared/simplify.ts` holds the method of the job that simplifies a pull request, and `shared/architecture.ts` that of the job that compares it with its [design](designs.md). The agents that test or simplify run the code of the pull request, so `refusesFork` in `shared/testing.ts` refuses a fork for both. When the bot that tests posts and could not test a criterion, the text of its review says so. `server/sources/findings.ts` finds that text by its 🤖. `shared/chat.ts` holds the rules of the [conversations of a project](chat.md), and the names and the instructions of the first teammate and of the [Chief of Staff](roadmaps.md). `shared/designs.ts` holds the method of the job that writes a [design](designs.md). Only this job has a `format`.

1. A bot belongs to a checkout (`sourceId`), not to a Ducky project. Two projects of the same checkout share their bots.
2. `useBotChoice` in `browser/components/BotChoice.tsx` copies the bot when the owner picks it. If the bot changes or goes away meanwhile, the form says so and waits. It never takes the new version by itself.
3. The launch carries the ID and the instructions of the bot, so the prompt can be rebuilt. `botProblem` in `shared/bots.ts` refuses a bot that changed since, its format included. The model, account and tool can differ, because the form lets the owner change them once.
4. A planned agent keeps what was approved. The server does not compare it with the bot again.
5. The launch record keeps only `botId`. `botOf` finds the name from it, so a new name is on older agents at once. Reusing an agent never changes whose it is.
6. A delete keeps the row, without its instructions, for the names of older agents.

`botSuggestions` holds the choices of the old saved configurations. They only fill a new bot. Ducky keeps the rows whose `side` is `second` for an older version, and does not read them. `adoptConfigurations` in `server/storage/bots.ts` moves them once, after a copy of the database next to it that ends with `.before-bots`.
