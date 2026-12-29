# Ducky

A dashboard for coding agents, tasks (Asana or GitHub Issues), GitHub pull requests and Play Console issues. It runs on the owner's Mac.

- `browser/` is the React page: `pages/`, `panels/` (dialogs), `components/`, `lib/`, `demo/`, `styles/`.
- `server/` is the Node server: `routes/`, `orchestrators/`, `sources/`, `storage/` (SQLite).
- `services/` has one folder for each service: Asana, GitHub, Play Console, Paseo and Orca. Nothing outside names one.
- `shared/` holds the schemas, prompts and link rules that both sides use.
- `proofs/` drives the page in Chrome. `deploy/` prepares access from other devices.

## Rules

- Never send a POST to port 4179 or write to `~/.ducky`. That is the owner's live copy, and it can start agents. Only the owner updates it, with `npm run release` or the page. Use `/?demo` or a scratch database.
- Never put real task titles, names or IDs in code, tests or logs.
- A test does not start Git, except in the files that `testing/git.ts` lists. See [Git in the tests](.agents/docs/quality.md#git-in-the-tests).
- Run `npm run check` before a push, then let CI run everything and wait for its result. See [What to run, and when](.agents/docs/quality.md#what-to-run-and-when).
- Commit, release, deploy or contact the VPS only when the owner asks.

## Read when needed

- [Architecture](.agents/docs/architecture.md) before a new feature, or a change that spans several folders.
- [Quality](.agents/docs/quality.md) before writing tests or reviewing.
- [User guide](docs/guide.md) for what the product does and its settings.
