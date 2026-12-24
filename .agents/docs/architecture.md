# Architecture

```
page (browser/) ── GET /api/snapshot every 15 s ──▶ server (server/) ──▶ paseo, orca, git
                ── POST launch or action ─────────▶                  ──▶ asana-agent, gh, uv
                                                                     ──▶ ~/.ducky/projects.sqlite
```

## A refresh

1. `server/server.ts` checks the caller and asks `orchestrators/index.ts` for projects, workspaces and agents. It merges the tools by checkout path.
2. `sources/index.ts` returns tasks, pull requests and Play Console issues from its caches. It reads the followed repository and the repository of each linked project.
3. `connections.ts` links agents to tasks and pull requests.
4. `snapshot` in `shared/schema.ts` validates the result. The page parses it with the same schema.
5. `browser/lib/work.ts` decides what needs attention.

## A change

1. Every minute, `watch` in `server/server.ts` takes the same snapshot without a page.
2. `server/activity.ts` compares it with what the previous one showed. A source that failed reports nothing, and neither does the first read of a task list.
3. The changes and the new state are saved together in SQLite, so a restart repeats nothing.
4. `server/push.ts` sends them to the devices that asked. The page shows them in **Since you left**, using times kept in the browser.

## A launch

1. The page builds the prompt with `shared/launch.ts` and shows it.
2. `server/launch.ts` rebuilds it and refuses a mismatch. Runs from the global **New run** form are handled in `server.ts`.
3. The request ID is reserved in SQLite, then the adapter creates a worktree and starts the agent. `orca.ts` first selects the account. It runs one launch at a time for each provider, because Orca has one active account. A `NotStarted` error releases the ID, since nothing reached an agent.
   - A new agent on a pull request can share the worktree that has its branch. `server/worktrees.ts` finds it for the form, and checks it again before the start.
   - `alone` runs one start at a time in each shared checkout, for a new agent and for a reused one. The tools list a new agent late, so `occupied` in `shared/launch.ts` also counts recent launches.
   - The branch of a shared Orca worktree has the launch ID of another agent. If a launch there is not confirmed, Ducky links it to the only agent that appeared in the worktree within five minutes.
4. The launch is confirmed. Without an answer it stays `uncertain` and is never repeated.

## Decisions

- **Each project names its own task source**: an Asana project or parent task, or the GitHub Issues of its repository. `shared/tasks.ts` holds what differs between the two. The form of a task ID tells them apart: `123` is in Asana, `owner/repo#12` is an issue.
- **The tools own the data.** Ducky stores only the project selection, project links, launches, paired devices and seven days of changes.
- **`DUCKY_REPOSITORY` is the followed checkout**, not this one. It sets the GitHub repository and the project for global runs.
- **An account is never guessed.** `accountFor` in `shared/launch.ts` chooses it for the page and the server. A lost default gives no account. Names can be email addresses, so only `/api/accounts` returns them. Everything else holds the ID.
- **Commands, not APIs.** The server runs CLIs that are already signed in, so it holds no credentials.
- **Two listeners.** Port 4179 trusts this Mac. Port 4180 exists only with `DUCKY_PUBLIC_ORIGIN` and requires a paired device. The listener decides the rules, never a header.
- **A release is a commit.** The Mac service runs `~/.ducky/current`, a link to a folder made by `deploy/release.mjs`. The workspace is only for development. `server/storage/backups.ts` copies the database each day and before each release, on this Mac only.
- **Ducky stays on the Mac.** The VPS only forwards requests through a tunnel that the Mac opens.
