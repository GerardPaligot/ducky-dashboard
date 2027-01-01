---
name: change-source
description: Fix or extend how Ducky reads tasks from Asana, GitHub Issues or a list of the owner, or GitHub pull requests, or how it links them to agents.
---

# Change a data source

Ducky asks a role, never a service: **tasks** or **code**. `server/sources/roles.ts` has the contract of each role, and `services/contract.ts` the one for its words. Each service has a folder: `services/asana/` (tasks) and `services/github/` (tasks and code). `services/mylist/` (tasks) runs [two commands of the owner](../../docs/flows/own-lists.md). Its `server.ts` runs the commands, turns their output into shared types and holds the cache times. Its `index.ts` has the words. `server/sources/sources.ts` combines the services, and `server/connections.ts` links agents to tasks and pull requests. Read [The services](../../docs/architecture.md#the-services) first, and the code as [Reading](../../../AGENTS.md#reading) says.

- Only read. Never write to Asana or GitHub. There are four exceptions, and `markTask` runs the command of the owner that [marks a task as done](../../docs/flows/own-lists.md#mark-as-done) in their own list. `mergePull` in `services/github/merges.ts` merges a pull request that the owner confirmed, or that a [final check](../../docs/flows/merge.md#without-a-click) approved in a project where the owner allows it. `rerunChecks` in `health.ts` there starts the [checks of the default branch](../../docs/flows/health.md#the-checks-again) again, after the owner confirmed it. `comment` and `close` in `closings.ts` there complete an issue [without a pull request](../../docs/flows/completions.md). `link`, `setBase` and the asynchronous merge in `stacks.ts` there are for [pull requests on top of each other](../../docs/flows/reviews.md#a-pull-request-on-top-of-the-one-below), in a project where the owner chose it.
- Put what differs between two services in their folders: IDs, links, names and prompts. When the others cannot do it, make it an optional part of the contract. Outside the folders, ask if the part is there and never compare a name. `services/names.test.ts` checks this.
- Keep the forms of the IDs of Asana and GitHub, because they are stored.
- Asana goes through the public `asana-cli` or the launcher of the owner, and one never replaces the other. Its token never leaves `server/sources/variables.ts` and that command. See [How Asana is asked](../../docs/flows/services.md#how-asana-is-asked).
- Keep `checkSensitivity` and `checkTask` on every Asana result. A restricted task hides the whole Asana list, on purpose.
- Keep a failed read distinct from an empty one: set `errors.<source>` and keep the other sources working. The service gives this key as `errors`. For issues it is `githubTasks`, because `github` is for pull requests.
- Read only what a project uses. Every read about a repository or a task list goes through the gate of `server/sources/gate.ts`. A refused read throws `Paused`, which is no failure. See [The services of a project](../../docs/flows/services.md).
- Limit calls. A refresh runs every 15 seconds while a page is open. Use `cached` or `byKey` from `cache.ts`, and keep the limits on linked tasks and pull requests. Wrap the read in `watched`, so that the minute check waits for it and its failure is logged. A new read of GitHub goes through `graphql` of `services/github/api.ts` with a name, and gives its cache `pace.rest`. See [The points of GitHub](../../docs/flows/github.md).
- Pass `late` only for what a page shows. A change must get the current answer or the failure.
- Say why a read failed with `explain` from `problems.ts`. Never show or log the output of a command.
- Identify a pull request by its URL and an issue by `owner/repo#12` in lower case, since numbers repeat across repositories. Never link by a matching name.

Declare a new read once in its role in `server/sources/roles.ts`, and once in the result of `createSources`. Put its code in a file of its own in the folder of the service, as `merges.ts` does. Every service of the role must have it, or it is optional. A test that does not use it does not have to change, because it spreads `fakeServices` from `server/services.fixture.ts`.

To add a service, follow [the steps](../../docs/architecture.md#to-add-a-service).

Test what every service of a role must do in `services/roles.test.ts`. Test the rest with a fake `read` passed to `createSources`, as `sources.test.ts` does. If the test needs a repository, use the one in memory. See [Git in the tests](../../docs/quality.md#git-in-the-tests). Use invented names and IDs in tests, never real ones. Finish with the `verify-ducky` skill.
