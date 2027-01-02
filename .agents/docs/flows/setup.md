# The setup with the command

Projects, bots, teams, settings, computers and devices from the terminal. The guide says [what the owner sees](../../../docs/guide.md#set-up-ducky-from-a-terminal). The service has every rule: `command/setup.ts` only asks and prints.

## One register of settings

`Setting` in `server/setup/setting.ts` is the shape of a setting: its key, what is allowed, how to read it and what the page sends to change it. `allSettings` in `settings.ts` lists them. From an entry come its line in `ducky settings`, its change with `ducky set`, and its place in the setup file.

- The words come from `shared/`, so the page and the command say the same.
- `edit` is for what a team gives to its projects, and `request` for the rest. `ducky set` sends either one to the address of the page, so its checks count.
- `asks` says why a change needs [a code](confirmations.md): it gives a right, spends more or removes something.
- `changedBy` names another command that already changes the setting. Never give it a second one.

The fields of a bot have the same shape, in `bot-fields.ts`.

## The reads

`GET /api/setup/:part` has one function for each part in `reads.ts`. A service that does not answer hides one value, and not the whole list. Only the owner reads these addresses, never a bot key or a paired device.

## The changes

Each one is an [action](confirmations.md) in `server/actions/setup-*.ts`, or `set.ts`.

- `outcome.ts` computes what a change of a bot, a workflow or a team does to each project, with the rules of `shared/follow.ts`. The page does the same.
- `again.ts` is for a lost answer. The code keeps the IDs of what to read again, and only digests of the values before and after. If one fits, Ducky knows how it ended.
- With `partly`, a tool can have changed before the save. The old value then proves nothing, so the end stays `unknown`.

## The file

`shared/schema/setup-file.ts` is its shape. Every object is strict, so a file cannot bring an account, a computer, a command, a path, a repository or a list of tasks. A bot has its name in place of its ID.

1. `file.ts` writes it. `checkLeaks` refuses a text with a secret, an address, a path or the title of a task, and its answer does not repeat the text.
2. `planNow` in `apply.ts` computes the places after the file. Nothing in it waits. When it needs something that Ducky did not read yet, `withPlan` reads it and makes the whole plan again. So nothing can change between the last plan and the save.
3. `apply-shown.ts` says each difference and each right that it gives.
4. `setups.apply` in `server/storage/setups.ts` saves everything in one transaction, with the ID of the code. After a lost answer, this ID says if it happened.

A setting is in the file with `inFile`, and then needs `edit` or `put`. An older file without it still works, and the setting does not change. Raise `fileFormat` only when an older Ducky would read a file wrongly.

## Add a setting

1. Write its entry in the file of its group, with words from `shared/`.
2. Give it `asks` if a value gives a right or spends more, and `inFile` if it says nothing about this computer or its accounts.
3. `settings.quick.test.ts` has its line: a good value, a wrong one, and when it needs a code.
