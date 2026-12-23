---
name: change-api
description: Add or change a Ducky HTTP route, snapshot field, access rule, launch profile or prompt, or SQLite table.
---

# Change the API or stored data

## Snapshot field

Add it to the schema in `shared/schema.ts`. Both sides parse with it, so an undeclared field is dropped. Fill it in `server/`, then in `browser/lib/demo.ts`.

## Route

Routes are in `server/server.ts`. For a POST:

1. Add the path to the allowlist near the top of `serve`. The Origin, `X-Ducky-Token`, JSON and size checks then apply.
2. Parse the body with a strict schema from `shared/`.
3. Return `{ error }` with a sentence the user can act on. Never include command output, tokens or task text.
4. Decide whether paired devices may call it. Routes under `/api/devices` stay local. The listener decides, never a header.

Never return 503. The page reads it as "the Mac is offline".

## Launch profile or prompt

Profiles are in `shared/schema.ts` and prompts in `shared/launch.ts`. The server rebuilds the prompt and refuses a launch if it differs from the one the user previewed, so change only the shared function.

Launches must stay safe to retry. The request ID is reserved in SQLite before the tool is called and confirmed after. Without an answer, the launch stays `uncertain` and is not repeated.

## Table

Tables are in `server/storage/`. The database holds the owner's real data. To change the schema, add tables or columns, or copy the file with `VACUUM INTO` before a rewrite, as `projects.ts` does. Test the upgrade from the previous schema. Deleting rows that the user asked to remove is fine. Delete the launch records that point to them in the same transaction.

Finish with the `verify-ducky` skill.
