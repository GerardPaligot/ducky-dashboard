# Change Ducky

This page is for people who change the code. The [README](README.md) says what Ducky does and how to install it.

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
  server.ts           The servers of its sockets, which have no port
  access.ts           Every check of a request, before its route runs
  routes/             One file for each feature
  launch.ts           Starting and messaging agents
  updates.ts          Offering a version and starting its update
  bindings.ts         Linking a project's tasks to a workspace
  connections.ts      Linking agents to tasks and pull requests
  orchestrators/      What every agent tool does
  sources/            Tasks and code from the services, and caching
  storage/            SQLite: projects, launches, devices, backups
services/           One folder for each service: Asana, GitHub, Paseo, Orca
  index.ts            The list of them
  contract.ts         What each role needs
shared/             Schemas, prompts and link rules used by both sides
  state/              What needs the owner, and the state of a task
relay/              The program on a server that joins Ducky and the paired computers
command/            The `ducky` command, and the service of a computer that joined
  dashboard/          Serves the page on its port, and on a socket for the paired devices, and passes what it asks to the service
before/             What agents, plans and pages from before a change still need
plugin/             The plugin for the own conversations of the owner in Claude Code and Codex
proofs/             Browser checks with sample data, one file for each topic
evals/              Answers of a real agent to invented work, run by hand
deploy/             Services, releases and access from other devices
.agents/            Docs and skills for Claude Code and Codex
```

[Architecture](.agents/docs/architecture.md) says where each part of a new feature goes, and follows a refresh through these files.

## Check and run your change

| Command                | What it does                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`        | Formatting, lengths, types, build, private values, every quick test and the other tests close to your change                                               |
| `npm run check -- all` | The same, with every test                                                                                                                                  |
| `npm run quick`        | The tests that only give data to a function, in a few seconds                                                                                              |
| `npm run proof`        | Drives the demo in Chrome for the proofs of your change, and saves screenshots. `npm run proof -- all` runs every proof, and `npm run proof -- <name>` one |
| `npm test`             | Every test with full output, or `npm test -- <file>` for one                                                                                               |
| `npm run setup`        | Installs Ducky on this computer, or repairs it                                                                                                             |
| `npm run release`      | Makes the latest checked commit of `main` the live Ducky                                                                                                   |

To run your own changes, use `npm ci`, `npm run build` and `npm start`, with another `DUCKY_PORT` and `DUCKY_DB` than the installed Ducky.

The last versions that Ducky was tested with are `gh` 2.103.3, Paseo 0.23.0, Orca 1.4.322, Claude Code 2.1.356 and Codex 0.177.4.

GitHub runs every check, every test and every proof on each pull request and on `main`, so `npm run check` is enough before a push. On one computer, one full run works at a time, and a full run that passed is not repeated for the same files. [Quality](.agents/docs/quality.md#what-to-run-and-when) says more. A commit of `main` with exactly the files of a pull request that passed does not run them again. Its result links to that run. The release tests need macOS, so GitHub skips them, and a release does not run them either. After a change in `deploy/`, run them on a Mac with `npm test -- deploy/setup.test.ts deploy/install.test.ts deploy/release.test.ts deploy/release-repository.test.ts deploy/remote.test.ts deploy/tunnel-mac.test.ts`. There, `npm run check` includes them when `deploy/release.mjs` changed.

Coding agents start from [AGENTS.md](AGENTS.md). Claude Code reads the same skills as Codex through `.claude/skills`.

## Add a package

A test reads the licence of each package in every `package-lock.json`. Run it with `npm test -- scripts/licences.test.ts`. CI runs it too, and refuses a licence that is not in the list of [scripts/licences.mjs](scripts/licences.mjs). Before you add one to this list, check that Ducky can keep [Apache 2.0](LICENSE) with it. If you copy code or a picture into the project, add its authors and its licence to [NOTICE](NOTICE).
