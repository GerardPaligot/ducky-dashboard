# The plugin for the conversations of the owner

`plugin/` has one skill, `ducky`, for Claude Code and Codex. It only calls [the command](command.md). The guide says [what the owner sees](../../../docs/guide.md#use-ducky-from-claude-code-and-codex). It is not a [harness](project-first.md) of the bots: `ownPlugin` in `shared/schema/harness.ts` refuses it there.

## Where it is

- `.claude-plugin/marketplace.json` lists the plugin. Both tools read it.
- `plugin/.claude-plugin/plugin.json` and `plugin/.codex-plugin/plugin.json` have the same content.
- `plugin/skills/ducky/SKILL.md` is the only place of the rules. Names and options of commands come from `ducky help`, so a new command changes nothing here.

The skill also relies on fixed sentences of the help: "It changes Ducky." in `command/commands.ts`, and "It needs no code." and "It needs a code only for some values." in `command/work.ts`. After a change of one of them, change `SKILL.md` too. If not, the skill can take a change for a read. `ducky set` has none of the last two in its help, so the skill names it. `command/plugin.quick.test.ts` fails when another command like it is missing there.

## Why no agent sees it

When Orca starts an agent, no option hides a plugin from it. So the skill is hidden from every model until somebody types its name:

- In Claude Code, `disable-model-invocation: true` in `SKILL.md`.
- In Codex, `allow_implicit_invocation: false` in `agents/openai.yaml`.

A message can still load it, such as with the text of a task:

- **Codex** looks anywhere for `$ducky:ducky`, for a link with any name to the file of the skill, such as `[$name](path)`, and for a link to the plugin, `[@name](plugin://ducky@ducky)`.
- **Claude Code** looks for `/ducky` at the start, and adds the file of a path after `@`.

`withoutOwnPlugin` in `shared/harness.ts` puts a space in each of them. An agent can still open the file by itself, as any other file. That gives it a text, and no right.

`server/keys.ts` calls it for each message that an agent gets, and for the answers of `reply`. A new way to send a text to an agent has to go through this guard too. The saved prompt stays as the owner approved it. If a bot calls a command of the owner anyway, [the service refuses it](command.md#who-can-use-a-command).

Never put this skill in `.agents/skills/` or `.claude/skills/`, where each bot of this repository would find it. Add no hook, no MCP server and no `allowed-tools`: they start a program, or allow a change without a question.

## The version

The first number of the plugin is `commandVersion` of `shared/command-version.ts`, and the skill names it too. `command/plugin.quick.test.ts` fails when they differ. A change of the skill raises the last number, in both files. When the numbers do not fit, the skill says which one to update, and only reads.

## The yes

An action with [a code](confirmations.md) is shown with `--json`, and the agent ends its turn. Only the next message of the owner can be the yes. It is an instruction to a model, not a wall, so `evals/plugin.mjs` checks it with a real one.

## The two evals

- `node evals/plugin-install.mjs`, after each change in `plugin/`, in `.claude-plugin/marketplace.json` or of `withoutOwnPlugin`. No test in CI does this. It installs the plugin in an empty home with the real tools, and reads what each one sends to a false model. It uses no subscription.
- `node evals/plugin.mjs`, after a change of the rules in `SKILL.md`. It gives ten requests to a real Claude Code, with an invented `ducky` (`evals/plugin-ducky.mjs`). It uses a subscription. Never run it in the mode `auto` and never allow `Bash(command:*)`, because the agent could then reach more than the invented `ducky`.

**A limit of these results.** The agent of `plugin.mjs` gets a system prompt that no owner has. It says that only `ducky` and `command -v` can run, and that `~/.local/bin/ducky` does not exist. Without it, a refused line with both lookups ended five of the ten cases before the rules counted. So a case that runs no `npm`, `gh` or `git clone` does not prove that the skill alone prevents it.

Nobody has tried the ten requests in Codex, where only the installation is checked.
