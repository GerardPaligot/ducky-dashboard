---
name: change-source
description: Fix or extend how Ducky reads tasks from Asana or GitHub Issues, GitHub pull requests or Play Console crashes and ANRs, or how it links them to agents.
---

# Change a data source

`server/sources/index.ts` combines the sources and holds the cache times. `asana.ts`, `github-issues.ts`, `pulls.ts` (pull requests) and `play-console.ts` run one command each through `run.ts` and turn its output into shared types. `server/connections.ts` links agents to tasks and pull requests.

- Only read. Never write to Asana, GitHub or Play Console. There are three exceptions. `mergePull` in `merges.ts` merges a pull request that the owner confirmed, or that a [final check](../../docs/flows/merge.md#without-a-click) approved in a project where the owner allows it. `rerunChecks` in `health.ts` starts the [checks of the default branch](../../docs/flows/health.md#the-checks-again) again, after the owner confirmed it. `commentIssue` and `closeIssue` in `closings.ts` complete an issue [without a pull request](../../docs/flows/completions.md).
- Put what differs between Asana and GitHub Issues in `shared/tasks.ts`: IDs, links, names and prompts.
- Asana goes through the installed `asana-cli` skill, which reads the Keychain. Play Console goes through the installed `android-vitals` skill.
- Keep `checkSensitivity` and `checkTask` on every Asana result. A restricted task hides the whole Asana list, on purpose.
- Keep a failed read distinct from an empty one: set `errors.<source>` and keep the other sources working. For issues that key is `githubTasks`, because `github` is for pull requests.
- Read only what a project uses. Every read about a repository, a task list or an app goes through the gate of `server/sources/gate.ts`. A refused read throws `Paused`, which is no failure. See [The services of a project](../../docs/flows/services.md).
- Limit calls. A refresh runs every 15 seconds while a page is open. Use `cached` or `byKey` from `cache.ts`, and keep the limits on linked tasks and pull requests. Wrap the read in `watched`, so that the minute check waits for it and its failure is logged. A new read of GitHub goes through `graphql` of `github.ts` with a name, and gives its cache `pace.rest`. See [The points of GitHub](../../docs/flows/github.md).
- Pass `late` only for what a page shows. A change must get the current answer or the failure.
- Say why a read failed with `explain` from `problems.ts`. Never show or log the output of a command.
- Identify a pull request by its URL and an issue by `owner/repo#12` in lower case, since numbers repeat across repositories. Never link by a matching name.

Declare a new read once, in the result of `createSources`. Put its code in a file of its own, as `merges.ts` does. A test that does not use it does not have to change, because it spreads `fakeServices` from `server/services.fixture.ts`.

Test with a fake `read` passed to `createSources`, as `sources.test.ts` does. If the test needs a repository, use the one in memory. See [Git in the tests](../../docs/quality.md#git-in-the-tests). Use invented names and IDs in tests, never real ones. Finish with the `verify-ducky` skill.
