# Ducky

A dashboard for coding agents, tasks (Asana, GitHub Issues or a list of the owner) and GitHub pull requests. It runs on the owner's Mac, or on their computer with Ubuntu 24.04 or later.

- `browser/` is the React page: `pages/`, `panels/` (dialogs), `components/`, `lib/`, `demo/`, `styles/`.
- `server/` is the service, which has no port: `routes/`, `orchestrators/`, `sources/`, `storage/` (SQLite).
- `services/` has one folder for each service: Asana, GitHub, Paseo, Orca and the list of the owner (`mylist`). Nothing outside names one.
- `shared/` holds the schemas, prompts and link rules that both sides use. `shared/state/` has the rules for what needs the owner and where a task is.
- `relay/` is the small program on a server that joins Ducky and the paired computers. It cannot read what it passes, and runs alone in its container.
- `command/` is the `ducky` command, and the service of a computer that joined. `command/dashboard/` serves the page, and passes what it asks by name to the service. This code is the only way to the service.
- `before/` is what agents, plans and pages from before a change still need.
- `plugin/` is the plugin for the owner's own conversations in Claude Code and Codex. The bots never get it: see [The plugin](.agents/docs/flows/plugin.md).
- `proofs/` drives the page in Chrome. `deploy/` prepares access from other devices.

## Rules

- Never send a POST to port 4179 or write to `~/.ducky`. That is the owner's live copy, and it can start agents. Only the owner updates it, with `npm run release`, `npm run setup`, `ducky update install`, `ducky update return` or the page. Never run `npm run setup` or `npm run remote:setup` outside a test. Use `/?demo` or a scratch database.
- Never put real task titles, names or IDs in code, tests or logs.
- Write a quick test first, with plain data. Use the whole service only for a route, a thing that Ducky saves, the start of an agent or a restart. See [Quick tests and service tests](.agents/docs/quality.md#quick-tests-and-service-tests).
- Test a flow with the command, and a screen with a proof. A new flow is rare. See [A flow or a proof](.agents/docs/quality.md#a-flow-or-a-proof).
- A proof checks only what somebody sees, clicks or types, and opens the screen in the state that it needs. See [Proofs](.agents/docs/quality.md#proofs).
- Leave the tests of what you change lighter than you found them: move what a cheaper test can check, and remove what is checked twice. Leave the other tests. See [The tests of each task](.agents/docs/quality.md#the-tests-of-each-task).
- A test does not start Git, except in the files that `testing/git.ts` lists. See [Git in the tests](.agents/docs/quality.md#git-in-the-tests).
- Run `npm run check` before a push, then let CI run everything and wait for its result. See [What to run, and when](.agents/docs/quality.md#what-to-run-and-when).
- Commit, release, deploy or contact the VPS only when the owner asks.

## Reading

- Search for a name first, then read only the functions that matter. Read a whole file only if it is short, or if most of it will change.
- Always read the code that you change, its callers and its tests.
- For a question that covers many files, start a helper agent. Ask for a short answer with files and lines, not their content. If you were told not to start other agents, search by yourself.
- Parts of a change that do not depend on each other can also go to helper agents. A helper never pushes, merges or posts. You are responsible for the whole work, so check the whole result.
- Before a compaction, or after a long search, write down the files and functions that matter. After a compaction, read again only what the next change needs.
- In `docs/guide.md`, search, then read only the section found. Never read the whole file.

## Read when needed

- [The database](.agents/docs/architecture.md#the-database), before a change that reads or saves data.
- The section that matters of [Architecture](.agents/docs/architecture.md), before a new feature or a change that spans several folders.
- The section that matters of [Quality](.agents/docs/quality.md), before writing tests or reviewing.
- Search in the [user guide](docs/guide.md) for what the product does and its settings.
