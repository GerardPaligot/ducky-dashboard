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
   - A fix of conflicts also has a turn for its pull request, because two projects can share a repository. The server reads the pull request again just before the start.
   - Two launches with the same `comparison` start from the same commit instead of `origin/HEAD`. `/api/projects/:id/start` gives that commit to the form. `competitors` in `shared/launch.ts` counts who holds the two places, for the page and the server.
4. The launch is confirmed. Without an answer it stays `uncertain` and is never repeated.

## A planned start

1. `POST /api/plans` checks the request like a launch and stores it with one condition in the table `plans`.
2. Every minute, before the snapshot of the watch, `server/plans.ts` checks each plan. The answer is wait, stop with a reason, or start. A source that fails means wait. Any other doubt means stop.
3. `completed` in each orchestrator says whether an agent ended its turn by itself. Paseo reports a stopped agent as finished, so `orchestrators/timeline.ts` looks for the metrics that Paseo adds only to a completed turn.
4. `fetchDefault` updates `origin/HEAD`. It can take minutes, and so can a new read of the task list. Ducky then reads the agents, the task and the condition again. The merge that the plan waited for must be in `origin/HEAD`.
5. The start is a normal launch with a `gate`. It checks the switch, the limit, the age of the last check and that the plan still exists. It runs just before the ID is reserved, with no wait in between, and again when Orca's turn comes.
6. The launch record is the only proof of a start. A plan with a confirmed record is deleted. With another record, or with an existing `ducky/` branch after a database restore, it is `unconfirmed` and never starts again.

## A cleanup of worktrees

1. The **Worktrees** page asks `/api/worktrees`, apart from the snapshot, because checking many checkouts is slow. `server/cleanup.ts` reads Git, the tools and GitHub, then puts each worktree in one group. A check that fails gives **Unknown**.
2. The page sends one removal per request, with the commit it showed. The server checks that worktree again without a cache, inside `alone`, and refuses if anything changed. GitHub can take seconds to answer, so the server reads the commit and the agents once more after it.
3. The tool that manages the worktree removes it, or Git does. Nothing is ever forced. The result comes from what Git and the disk show after, not from the answer of the tool.

## A request to send work

1. `server/publish.ts` finds the worktrees with work that GitHub does not have, and the one agent of each that can send it. It reads Git first and asks GitHub only when something is left. Only the overview does this, because a project does not know every agent of a worktree.
2. The page shows the message of `shared/publish.ts`. `POST /api/publish` reads everything again without the cache, rebuilds the message and refuses a mismatch.
3. The request is reserved, sent and confirmed like a launch, in the same turn of the worktree. This route is the only one that sends to a checkout with changes.
4. The request is over when GitHub has the work. Until then, `publicationState` says if it was sent, is not confirmed, or left work that is not pushed.

## A fix of conflicts

1. `/api/projects/:id/author` finds the agent that wrote the pull request, or says why it cannot be reused. It only fills the form. The launch checks everything again.
2. The fix is a launch with the profile `conflict-fixer`. `shared/conflicts.ts` works out its state from the launches, the agents and the pull request, for the page and for the refusal of a second fix. It counts the launches of every project, also those that a tool that is down hides.
3. When GitHub shows no conflict after it, the overview saves `done` in the launch, so a later conflict is a new one. An answer of GitHub can be a minute old, so Ducky waits two minutes before it says that conflicts remain. It then saves `ended`, so later work of the same agent does not look like the fix.

## An update

1. `server/sources/main.ts` reads the commits of `main` and their CI with one `gh` call. `server/updates.ts` offers the latest one that passed and is newer than the live release.
2. The page asks for that commit or the previous release. The server refuses any other.
3. `updates.ts` starts `deploy/release.mjs` as its own macOS job, because the script stops the service of Ducky. The job's file stays in `LaunchAgents` until the script ends, so a restart of the Mac runs it again. Each step of the script can run twice.
4. The script writes its step to `~/.ducky/update.json` and holds a SQLite lock, which macOS frees if the script dies.
5. From the step `restart`, the server refuses new requests. The script waits until `sending` in `/api/update` is 0, then restarts the service.

## Decisions

- **Each project names its own task source**: an Asana project or parent task, or the GitHub Issues of its repository. `shared/tasks.ts` holds what differs between the two. The form of a task ID tells them apart: `123` is in Asana, `owner/repo#12` is an issue.
- **The tools own the data.** Ducky stores only the project selection, project links, launches, planned agents, kept results, paired devices, seven days of changes, and for each pull request the last known answer about conflicts and what the owner hid.
- **`DUCKY_REPOSITORY` is the followed checkout**, not this one. It sets the GitHub repository and the project for global runs.
- **An account is never guessed.** `accountFor` in `shared/launch.ts` chooses it for the page and the server. A lost default gives no account. Names can be email addresses, so only `/api/accounts` returns them. Everything else holds the ID.
- **Commands, not APIs.** The server runs CLIs that are already signed in, so it holds no credentials.
- **Ducky never writes to GitHub.** Agents do, with `gh`, when the prompt allows it. `comments` in a launch holds the account and the audience that the form showed, and the server refuses the launch if either changed.
- **Two listeners.** Port 4179 trusts this Mac. Port 4180 exists only with `DUCKY_PUBLIC_ORIGIN` and requires a paired device. The listener decides the rules, never a header.
- **A release is a commit.** It comes from GitHub, never from this folder, except with `npm run release -- local`. The Mac service runs `~/.ducky/current`, a link to a folder made by `deploy/release.mjs`. The workspace is only for development. `server/storage/backups.ts` copies the database each day and before each release, on this Mac only.
- **Ducky stays on the Mac.** The VPS only forwards requests through a tunnel that the Mac opens.
