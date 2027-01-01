---
name: change-orchestrator
description: Fix or extend how Ducky lists, launches, messages, opens or stops Paseo and Orca agents, or add another agent tool.
---

# Change an agent tool

The agent tools do the role **agents**. `server/orchestrators/index.ts` defines its contract, `Orchestrator`, and merges all tools by checkout path. `services/paseo/` and `services/orca/` each adapt one CLI. `server.ts` runs it, and `index.ts` has its ID, its words and what only this tool does. Read [The services](../../docs/architecture.md#the-services) first, and the code as [Reading](../../../AGENTS.md#reading) says.

- Check the real CLI output first with a read-only command, such as `paseo ls --global --background --json` or `orca agent list --json`. Show its shape, not its content.
- Parse only the fields you use, with zod.
- Leave out `stop` or `open` if the tool lacks it. The page hides the button. Do not emulate a missing feature.
- `tools` gives what the orchestrator can start now, with its own names. Never list a tool in the code, and never compare the ID of one, except where a fact is only true for it: the mark of a skill (`shared/skills.ts`), the format of a record (`server/readers/`), where a tool keeps its records in the data of Orca (`services/orca/at.ts`), an account in an organization (`server/account-owner.ts`), and the base of a Paseo provider (`services/paseo/providers.ts`). It rejects when there is no answer, because an empty list says that every tool is gone. A tool that it cannot name has `unread`.
- A refusal because the tool has no chat is `WithoutChat`: nothing started. `OpenedTerminal` is an agent that started where Ducky cannot read it, so its launch is never repeated. See [The tool](../../docs/flows/launch.md#the-tool).
- An account that the orchestrator does not list is `active`, with `unlisted`. Never select or check it.
- `accounts` sets `owner` with `ownerOf` (`server/account-owner.ts`), and `usual` for the one that a start uses when nobody chose. Without `owner`, Ducky never finds a listed account on another computer. Leave it out only if the tool does not say whose the account is. See [The account there](../../docs/flows/computers.md#the-account-there).
- Without `asker`, or when it cannot tell who began the turn, the [conversation of a task](../../docs/flows/talks.md) can read, but Ducky refuses all its actions.
- Without `parentOf`, [the rule of the command](../../docs/flows/command.md#who-can-use-a-command) takes an agent that a bot started for one of the owner. It must reject when the tool cannot tell, so that the change is refused.
- Without `asking`, an agent that waits inside its turn [stays with the owner](../../docs/flows/unblock.md#a-question-inside-a-turn). `asking` must tell a question from a permission. It returns nothing for a permission, and "unreadable" for a question that it cannot read or match. An adapter that returns questions needs `reply` too, which gives them their answers.
- Every tool has `glance`, the short list that Ducky reads every few seconds. It runs one command, gives the same IDs and times as `inventory`, and rejects in every case without an answer, also without the CLI.
- Throw when the tool is installed but fails, so its source shows an error and agent reuse is refused. Return `null` from `inventory` when the CLI is not found. Never return an empty list for a failure, because linked projects would disappear.
- Never let a launch inherit the calling chat's identity. See the environment cleanup at the top of `services/orca/server.ts`.
- Keep recognizing earlier launches: the label `ducky` in Paseo, the `ducky/` branch in Orca, and `factory` in both from before the rename.

- What only one tool does is an optional part of `AgentsWords` in `services/contract.ts`, such as `activeAccount`. Never compare the ID of a tool outside its folder. `services/names.test.ts` checks this.

To add a tool, follow [the steps](../../docs/architecture.md#to-add-a-service). `orchestratorId` and `orchestratorNames` in `shared/schema/tools.ts` come from the list of the services.

Test what every tool must do in `services/roles.test.ts`. Test the rest with a fake runner, as `services/orca/server.test.ts` does, and with the repository in memory. See [Git in the tests](../../docs/quality.md#git-in-the-tests). Never launch, message or stop a real agent to test. Finish with the `verify-ducky` skill.
