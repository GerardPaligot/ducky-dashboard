# Architecture

```
page (browser/) ── GET /api/snapshot every 15 s ──▶ server (server/) ──▶ paseo, orca, git
                ── POST launch or action ─────────▶                  ──▶ asana-agent, gh, uv
                                                                     ──▶ ~/.ducky/projects.sqlite
```

## A refresh

1. `server/server.ts` checks the caller and asks `orchestrators/index.ts` for projects, workspaces and agents. It merges the tools by checkout path.
2. `sources/index.ts` returns tasks, pull requests and issues from its caches.
3. `connections.ts` links agents to tasks and pull requests.
4. `snapshot` in `shared/schema.ts` validates the result. The page parses it with the same schema.
5. `browser/lib/work.ts` decides what needs attention.

## A change

1. Every minute, `watch` in `server/server.ts` takes the same snapshot without a page.
2. `server/activity.ts` compares it with what the previous one showed. A source that failed reports nothing.
3. The changes and the new state are saved together in SQLite, so a restart repeats nothing.
4. `server/push.ts` sends them to the devices that asked. The page shows them in **Since you left**, using times kept in the browser.

## A launch

1. The page builds the prompt with `shared/launch.ts` and shows it.
2. `server/launch.ts` rebuilds it and refuses a mismatch. Runs from the global **New run** form are handled in `server.ts`.
3. The request ID is reserved in SQLite, then the adapter creates a worktree and starts the agent.
4. The launch is confirmed. Without an answer it stays `uncertain` and is never repeated.

## Decisions

- **The tools own the data.** Ducky stores only the project selection, project links, launches, paired devices and seven days of changes.
- **`DUCKY_REPOSITORY` is the followed checkout**, not this one. It sets the GitHub repository and the project for global runs.
- **Commands, not APIs.** The server runs CLIs that are already signed in, so it holds no credentials.
- **Two listeners.** Port 4179 trusts this Mac. Port 4180 exists only with `DUCKY_PUBLIC_ORIGIN` and requires a paired device. The listener decides the rules, never a header.
- **Ducky stays on the Mac.** The VPS only forwards requests through a tunnel that the Mac opens.
