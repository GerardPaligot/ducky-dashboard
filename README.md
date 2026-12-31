# Ducky

Ducky shows your coding agents, tasks and GitHub pull requests on one page. Each project takes its tasks from Asana, from GitHub Issues or from what you write. A Git folder is enough for a project, also without GitHub. You can start, follow and message agents in Paseo and Orca from it. It runs on your Mac and uses the tools you are already signed in to.

## Run it

Ducky works only on macOS for now. You need:

| Needed                                       | Version                              | Tested with                        |
| -------------------------------------------- | ------------------------------------ | ---------------------------------- |
| macOS                                        | 13.5 or later                        |                                    |
| Node.js, with npm                            | The one of [.nvmrc](.nvmrc) or later |                                    |
| Git                                          | 2.41 or later                        |                                    |
| `gh`, signed in                              |                                      | 2.103.3                            |
| Paseo or Orca                                |                                      | Paseo 0.23.0, Orca 1.4.322         |
| A coding agent, such as Claude Code or Codex |                                      | Claude Code 2.1.356, Codex 0.177.4 |

Asana and the [access from other devices](docs/guide.md#use-ducky-from-other-devices) are optional.

In the folder that you downloaded:

```sh
npm run setup
```

It checks what is needed, installs the latest version that passed its tests, and prints the address of the page. If something is missing, it says how to get it and changes nothing. Until the project is public, your GitHub account needs access to its repository.

The [user guide](docs/guide.md#install-ducky) continues with the first project and the first agent. To try Ducky with sample data, open <http://127.0.0.1:4179/?demo>.

An agent works with your rights. Read [what an agent can do on this Mac](docs/guide.md#what-an-agent-can-do-on-this-mac) before you use Ducky in a public repository. To report a security problem, see [SECURITY.md](SECURITY.md).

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
  sources/            Tasks and code from the services, and caching
  storage/            SQLite: projects, launches, devices, backups
services/           One folder for each service: Asana, GitHub, Paseo, Orca
  index.ts            The list of them
  contract.ts         What each role needs
shared/             Schemas, prompts and link rules used by both sides
relay/              The program on a server that joins Ducky and the paired computers
command/            The `ducky` command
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
| `npm run setup`        | Installs Ducky on this Mac, or repairs it                                             |
| `npm run release`      | Makes the latest checked commit of `main` the live Ducky                              |

To run your own changes, use `npm ci`, `npm run build` and `npm start`, with another `DUCKY_PORT` and `DUCKY_DB` than the installed Ducky.

GitHub runs every check, every test and every proof on each pull request and on `main`, so `npm run check` is enough before a push. On one computer, one full run works at a time, and a full run that passed is not repeated for the same files. [Quality](.agents/docs/quality.md#what-to-run-and-when) says more. A commit of `main` with exactly the files of a pull request that passed does not run them again. Its result links to that run. The release tests need macOS, so GitHub skips them, and a release does not run them either. After a change in `deploy/`, run them on a Mac with `npm test -- deploy/setup.test.ts deploy/install.test.ts deploy/release.test.ts deploy/release-repository.test.ts deploy/remote.test.ts`. There, `npm run check` includes them when `deploy/release.mjs` changed.

Coding agents start from [AGENTS.md](AGENTS.md). Claude Code reads the same skills as Codex through `.claude/skills`.
