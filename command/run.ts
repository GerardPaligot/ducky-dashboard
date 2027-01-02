// `ducky run`: an agent without a task, in the project of this folder or a named one.
import { type Option } from "./arguments.ts";
import { type Command } from "./commands.ts";
import { confirmed } from "./confirm.ts";
import { Failed } from "./service.ts";

const choices = [
  ...["account", "bot", "computer", "model", "reasoning", "tool", "use"],
] as const satisfies Option[];

export const runCommand: Command = {
  name: "run",
  usage: `ducky run <text>
      [--use <work>] [--bot <bot>] [--tool <tool>] [--account <account>] [--model <model>] [--reasoning <level>]
      [--computer <name>] [--prompts] [--confirm <code>] [--wait] [--project <name>] [--json]`,
  about:
    "Starts an agent without a task, with your text. Each option changes one choice.",
  example: 'ducky run "Explain how the cache works."',
  answers:
    "What will happen, with the code that does it. With --json, the same as JSON, and with the code the result with its IDs.",
  options: ["confirm", "json", "project", ...choices, "prompts", "wait"],
  kind: "owner",
  async run(given, tools) {
    const [text, ...more] = given.values;
    if (!text || more.length)
      throw new Failed(2, "Write what the agent must do, between quotes.");
    const input = {
      text,
      ...Object.fromEntries(
        choices.flatMap((name) =>
          given[name] === undefined ? [] : [[name, given[name]]],
        ),
      ),
    };
    return confirmed(given, tools, { action: "run", input, follows: "agent" });
  },
};
