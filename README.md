# Ducky

Ducky shows your coding agents, tasks, GitHub pull requests and Play Console issues on one page. Each project takes its tasks from Asana, from GitHub Issues or from what you write. A Git folder is enough for a project, also without GitHub. You can start, follow and message agents in Paseo and Orca from it. It runs on your Mac and uses the tools you are already signed in to.

## Run it

You need npm and the Node.js version in [.nvmrc](.nvmrc).

```sh
npm ci
cp .env.example .env   # then set DUCKY_REPOSITORY
npm run build
npm start
```

Open <http://127.0.0.1:4179/>. To try it with sample data, open <http://127.0.0.1:4179/?demo>.

The [user guide](docs/guide.md) explains how to connect each tool, link projects, launch agents and pair other devices.

## Find your way

```
browser/            The page (React)
  App.tsx             Layout, navigation and the open dialog
  pages/              One file for each view
  panels/             One file for each dialog
  components/         Shared pieces
  lib/                Rules, state and the connection to the server
  demo/               The sample data, and a server for it inside the page
  styles/             One file for each topic
server/             The local server (Node)
  index.ts            Startup and settings
  server.ts           Both listeners
  access.ts           Every check of a request, before its route runs
  routes/             One file for each feature
  launch.ts           Starting and messaging agents
  updates.ts          Offering a version and starting its update
  bindings.ts         Linking a project's tasks to a workspace
  connections.ts      Linking agents to tasks and pull requests
  orchestrators/      What every agent tool does
  sources/            Tasks, code and crashes from the services, and caching
  storage/            SQLite: projects, launches, devices, backups
services/           One folder for each service: Asana, GitHub, Play Console, Paseo, Orca
  index.ts            The list of them
  contract.ts         What each role needs
shared/             Schemas, prompts and link rules used by both sides
proofs/             Browser checks with sample data, one file for each topic
evals/              Answers of a real agent to invented work, run by hand
deploy/             Mac services, releases and access from other devices
.agents/            Docs and skills for Claude Code and Codex
```

[Architecture](.agents/docs/architecture.md) says where each part of a new feature goes, and follows a refresh through these files.

## Change it

| Command                | What it does                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `npm run check`        | Formatting, lengths, types, build, private values and the tests close to your change  |
| `npm run check -- all` | The same, with every test                                                             |
| `npm run proof`        | Drives the demo in Chrome and saves screenshots, or `npm run proof -- <name>` for one |
| `npm test`             | Every test with full output, or `npm test -- <file>` for one                          |
| `npm run release`      | Makes the latest checked commit of `main` the live Ducky                              |

GitHub runs every check, every test and every proof on each pull request and on `main`, so `npm run check` is enough before a push. On one Mac, one full run works at a time, and a full run that passed is not repeated for the same files. [Quality](.agents/docs/quality.md#what-to-run-and-when) says more. A commit of `main` with exactly the files of a pull request that passed does not run them again. Its result links to that run. The release tests need macOS, so GitHub skips them, and a release does not run them either. After a change in `deploy/`, run them on a Mac with `npm test -- deploy/release.test.ts deploy/release-repository.test.ts deploy/remote.test.ts`. There, `npm run check` includes them when `deploy/release.mjs` changed.

Coding agents start from [AGENTS.md](AGENTS.md). Claude Code reads the same skills as Codex through `.claude/skills`.
