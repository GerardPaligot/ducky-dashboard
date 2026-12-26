# A bot

A bot is a name, a picture, one job, a setup and instructions. `shared/schema/bots.ts` holds its shape. In the code, a job is a `ProfileId`, because launches and prompts already used that name.

Each job in `shared/schema/profiles.ts` has a `review` property. It says if the job is a review, and if it can post its findings. A rule about reviews reads it, and does not name a job. `botReviews` in the same file lists the reviews that need a bot, with the text of their button and whether they can start on a pull request from a fork. `shared/performance.ts` and `shared/simplify.ts` hold the method of a job, which comes before the instructions of the bot.

1. A bot belongs to a checkout (`sourceId`), not to a Ducky project. Two projects of the same checkout share their bots.
2. `useBotChoice` in `browser/components/BotChoice.tsx` copies the bot when the owner picks it. If the bot changes or goes away meanwhile, the form says so and waits. It never takes the new version by itself.
3. The launch carries the ID and the instructions of the bot, so the prompt can be rebuilt. `botProblem` in `shared/bots.ts` refuses a bot that changed since. The model, account and tool can differ, because the form lets the owner change them once.
4. A planned agent keeps what was approved. The server does not compare it with the bot again.
5. The launch record keeps only `botId`. `botOf` finds the name from it, so a new name is on older agents at once. Reusing an agent never changes whose it is.
6. A delete keeps the row, without its instructions, for the names of older agents.

`botSuggestions` holds the choices of the old saved configurations. They only fill a new bot. Ducky keeps the rows whose `side` is `second` for an older version, and does not read them. `adoptConfigurations` in `server/storage/bots.ts` moves them once, after a copy of the database next to it that ends with `.before-bots`.
