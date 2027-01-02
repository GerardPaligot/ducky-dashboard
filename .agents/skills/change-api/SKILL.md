---
name: change-api
description: Add or change a Ducky HTTP route, snapshot field, access rule, launch profile or prompt, or SQLite table.
---

# Change the API or stored data

## Snapshot field

Add it to `shared/schema/snapshot.ts`, with its shape in `shared/schema/<topic>.ts`. Both sides parse with it, so an undeclared field is dropped. Fill it in `server/snapshots.ts`, then in `browser/demo/routes/snapshot.ts`.

A page gets only a short form of a finished workflow. A new field of a workflow stays out of it until `shortForm` in `shared/history.ts` has it, and nothing says that it was dropped.

## Route

Each feature declares its routes in `server/routes/<feature>.ts`, with one line in `server/routes/index.ts`.

1. Leave `access` out to get the strict rules: this Mac or a paired device, and for a change also the JSON and size checks. `server/access.ts` applies them before the route runs. The dashboard checks the Origin and `X-Ducky-Token` before (`command/dashboard/guard.ts`). Set `access` only when the route is about devices, and explain why.
2. Parse the body with a strict schema from `shared/schema/`.
3. Return `{ error }` with a sentence the user can act on. Never include command output, tokens or task text. The only exception is the sentence that GitHub gives for a merge that it refused, which `whyRefused` in `services/github/merges.ts` takes out of the output of `gh`.
4. If the page asks it, give it a name in `shared/page-calls.ts` and a line in `command/dashboard/addresses.ts`. This line has its command, or the reason why only the page needs it. Then answer the name in `browser/demo/routes/<feature>.ts`. `command/dashboard/one-door.quick.test.ts` and a test of the demo check the lists.
5. Give it a command. A read that no other command has is a row in `command/show.ts`, and `owned` on the route refuses it to a bot.
6. List each new POST route in `server/touched.test.ts`, which fails without it. When the request does not say what it changes, set `touches` on the route or teach `server/touched.ts`, or every project is read again. If the change is for the owner, it also needs an action in `server/actions/`, or a place with a reason in a list of `server/actions/actions.quick.test.ts`, which fails without it. See [Add a command](../../docs/flows/confirmations.md#add-a-command).

Never return 503. The page reads it as "the Mac is offline".

A new key of an agent comes from `newKey`, goes in the prompt as `Authorization: Bearer <key>`, and needs a line in both `findersOf` and `countsAgain` of `server/keys-end.ts`, one in `hasAnswer` there if it is for one answer, and its prompt in `prompts` of `server/keys.test.ts`. `server/keys.ts` puts it in a file, and refuses it in any other form.

## Launch profile or prompt

A profile is one use of a [bot](../../docs/flows/bots.md), such as "Review performance". `shared/schema/kinds.ts` says which kinds of bots have it, so add a new one there too. Profiles are in `shared/schema/profiles.ts` and prompts in `shared/launch.ts`. What a prompt says about one service, such as a command, goes in `services/<folder>/index.ts`. The server rebuilds the prompt and refuses a launch if it differs from the one the user previewed, so change only these shared files. A new prompt says once [who decides how a bot works](../../docs/flows/project-first.md), and that document says what a changed sentence needs.

Launches must stay safe to retry. The request ID is reserved in SQLite before the tool is called and confirmed after. Without an answer, the launch stays `uncertain` and is not repeated.

## Table

Tables are in `server/storage/`, one file for each topic, listed in `index.ts`. The database holds the owner's real data. To change the schema, add tables or columns, or copy the file with `VACUUM INTO` before a rewrite, as `projects.ts` does. Test the upgrade from the previous schema. Deleting rows that the user asked to remove is fine. Delete the launch records that point to them in the same transaction.

Test a route that reads a repository with the one in memory. See [Git in the tests](../../docs/quality.md#git-in-the-tests).

Finish with the `verify-ducky` skill.
