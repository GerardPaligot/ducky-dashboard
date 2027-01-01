// The commands that do what the page does to a task. Each one only names an action and its
// values. The service decides what it means, and `confirmed` asks before it happens.
import { type Given, type Option } from "./arguments.ts";
import { type Command } from "./commands.ts";
import { checkWait, confirmed } from "./confirm.ts";
import { Failed } from "./service.ts";

const wrong = (sentence: string) => new Failed(2, sentence);

// The options of every action.
const shared: Option[] = ["confirm", "json", "project"];

const answers =
  "What will happen, with the code that does it. With --json, the same as JSON, and with the code the result with its IDs.";

// The task of the command, and the text after it.
function taskAndText({ values }: Given, usage: string) {
  const [task, text, ...more] = values;
  if (!task) throw wrong(`Give the number of one task, such as ${usage}.`);
  if (more.length) throw wrong("Put the text between quotes.");
  return { task, text };
}

function onlyTask(given: Given, usage: string) {
  const { task, text } = taskAndText(given, usage);
  if (text !== undefined) throw wrong("Give the number of one task, alone.");
  return { task };
}

// A command about a task that began, with or without a text.
const follow = (
  name: string,
  {
    hasText,
    waits,
    ...rest
  }: Pick<Command, "about" | "example"> & { hasText?: true; waits?: true },
): Command => ({
  ...{ name, answers, kind: "owner" },
  usage: `ducky ${name} <task>${hasText ? " [text]" : ""} [--confirm <code>]${waits ? " [--wait]" : ""} [--project <name>] [--json]`,
  options: [...shared, ...(waits ? (["wait"] as const) : [])],
  run: (given, tools) =>
    confirmed(given, tools, {
      action: name,
      input: (hasText ? taskAndText : onlyTask)(given, rest.example),
    }),
  ...rest,
});

const startOptions = [
  ...["account", "after", "bot", "computer", "design", "idea", "merge"],
  ...["model", "note", "pull", "reasoning", "refine", "related", "tool"],
  ...["use", "with", "without"],
] as const satisfies Option[];

// What to start on: a task, a pull request or the text of an idea.
function startInput(given: Given) {
  const [task, ...more] = given.values;
  if (more.length) throw wrong("Give one task. Put a text between quotes.");
  if (
    [task, given.pull, given.idea].filter((v) => v !== undefined).length !== 1
  )
    throw wrong("Give one task, or one of --pull and --idea.");
  const pull = given.pull?.replace("#", "");
  if (pull !== undefined && !/^[1-9]\d{0,9}$/.test(pull))
    throw wrong("Give the number of a pull request after --pull.");
  if (given.merge && !["me", "ducky"].includes(given.merge))
    throw wrong("Say who merges: --merge me, or --merge ducky.");
  return {
    ...Object.fromEntries(
      startOptions.flatMap((name) =>
        given[name] === undefined ? [] : [[name, given[name]]],
      ),
    ),
    ...(task !== undefined && { task }),
    ...(pull && { pull: Number(pull) }),
  };
}

export const workCommands: Command[] = [
  {
    name: "start",
    usage: `ducky start <task> | --pull <number> | --idea <text>
      [--use <work>] [--bot <bot>] [--tool <tool>] [--account <account>] [--model <model>] [--reasoning <level>]
      [--computer <name>] [--note <text>] [--related] [--design <bot or none>] [--refine] [--after <task>]
      [--with <bot>] [--without <bot>] [--merge <me or ducky>] [--prompts]
      [--confirm <code>] [--wait] [--project <name>] [--json]`,
    about:
      "Starts an agent, with what the page would choose. Each option changes one choice. You can repeat --with and --without.",
    example: "ducky start 42",
    answers,
    options: [...shared, ...startOptions, "prompts", "wait"],
    kind: "owner",
    async run(given, tools) {
      const input = startInput(given);
      checkWait(given, given.pull === undefined);
      return confirmed(given, tools, { action: "start", input });
    },
  },
  follow("message", {
    about:
      "Sends your text to the author after a final check. Without a text, sends what the page offers: a second opinion, the request for a pull request, or a first message to the Chief of Staff.",
    example: 'ducky message 42 "Use the short name."',
    ...{ hasText: true, waits: true },
  }),
  follow("stop", {
    about:
      "Stops the design, the split or the workflow of a task, or else its agent. It also takes the ID of an agent.",
    example: "ducky stop 42",
  }),
  follow("resume", {
    about: "Continues a workflow that stopped.",
    example: "ducky resume 42",
    waits: true,
  }),
  follow("retry", {
    about:
      "Sends the findings without an answer again, or starts a sub task again.",
    example: "ducky retry 42",
    waits: true,
  }),
  follow("check", {
    about: "Asks for a new final check, with or without a text for it.",
    example: "ducky check 42",
    ...{ hasText: true, waits: true },
  }),
];
