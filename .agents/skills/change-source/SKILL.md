---
name: change-source
description: Fix or extend how Ducky reads Asana tasks, GitHub pull requests or Play Console crashes and ANRs, or how it links them to agents.
---

# Change a data source

`server/sources/index.ts` combines the sources and holds the cache times. `asana.ts`, `github.ts` and `play-console.ts` run one command each through `run.ts` and turn its output into shared types. `server/connections.ts` links agents to tasks and pull requests.

- Only read. Never write to Asana, GitHub or Play Console.
- Asana goes through the installed `asana-cli` skill, which reads the Keychain. Play Console goes through the installed `android-vitals` skill.
- Keep `checkSensitivity` and `checkTask` on every Asana result. A restricted task hides the whole Asana list, on purpose.
- Keep a failed read distinct from an empty one: set `errors.<source>` and keep the other sources working.
- Limit calls. A refresh runs every 15 seconds per tab. Use `cached` or `byKey` from `cache.ts`, and keep the limits on linked tasks and pull requests.
- Identify a pull request by its URL, since numbers repeat across repositories. Never link by a matching name.

Test with a fake `read` passed to `createSources`, as `sources.test.ts` does. Use invented names and IDs in tests, never real ones. Finish with the `verify-ducky` skill.
