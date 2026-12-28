---
name: change-orchestrator
description: Fix or extend how Ducky lists, launches, messages, opens or stops Paseo and Orca agents, or add another agent tool.
---

# Change an agent tool

`server/orchestrators/index.ts` defines the `Orchestrator` interface and merges all tools by checkout path. `paseo.ts` and `orca.ts` each adapt one CLI.

- Check the real CLI output first with a read-only command, such as `paseo ls --global --background --json` or `orca agent list --json`. Show its shape, not its content.
- Parse only the fields you use, with zod.
- Leave out `stop` or `open` if the tool lacks it. The page hides the button. Do not emulate a missing feature.
- Without `asker`, or when it cannot tell who began the turn, the [conversation of a task](../../docs/flows/talks.md) can read, but Ducky refuses all its actions.
- Without `asking`, an agent that waits inside its turn [stays with the owner](../../docs/flows/unblock.md#a-question-inside-a-turn). `asking` must tell a question from a permission. It returns nothing for a permission, and "unreadable" for a question that it cannot read or match. An adapter that returns questions needs `reply` too, which gives them their answers.
- Throw when the tool is installed but fails, so its source shows an error and agent reuse is refused. Return `null` from `inventory` when the CLI is not found. Never return an empty list for a failure, because linked projects would disappear.
- Never let a launch inherit the calling chat's identity. See the environment cleanup at the top of `orca.ts`.
- Keep recognizing earlier launches: the label `ducky` in Paseo, the `ducky/` branch in Orca, and `factory` in both from before the rename.

To add a tool, write its adapter, then add its ID and name to `orchestratorId` and `orchestratorNames` in `shared/schema/tools.ts`, its hint to `checks` in `server/messages.ts`, and its factory to `create` in `server/index.ts`. The type checker finds the remaining places.

Test with a fake runner, as `orca.test.ts` does, and with the repository in memory. See [Git in the tests](../../docs/quality.md#git-in-the-tests). Never launch, message or stop a real agent to test. Finish with the `verify-ducky` skill.
