// The commands that do what the page does to a task. Each one only names an action and its
// values. The service decides what it means, and `confirmed` asks before it happens.
import { resolve } from "node:path";
import { type Given, type Option } from "./arguments.ts";
import { type Command } from "./commands.ts";
import { checkWait, confirmed } from "./confirm.ts";
import { readFields } from "./input.ts";
import { noProject } from "./project.ts";
import { Failed, type Service } from "./service.ts";
import { clean } from "./clean.ts";
import { hereAnswer } from "./answers.ts";
import { actionList, type ActionList } from "../shared/schema/confirmations.ts";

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
    prompts,
    waits,
    ...rest
  }: Pick<Command, "about" | "example"> & {
    hasText?: true;
    prompts?: true;
    waits?: true;
  },
): Command => ({
  ...{ name, answers, kind: "owner" },
  usage: `ducky ${name} <task>${hasText ? " [text]" : ""} [--confirm <code>]${prompts ? " [--prompts]" : ""}${waits ? " [--wait]" : ""} [--project <name>] [--json]`,
  options: [
    ...shared,
    ...(prompts ? (["prompts"] as const) : []),
    ...(waits ? (["wait"] as const) : []),
  ],
  run: (given, tools) =>
    confirmed(given, tools, {
      action: name,
      input: (hasText ? taskAndText : onlyTask)(given, rest.example),
    }),
  ...rest,
});

const noCode = "One sentence. With --json, the same as JSON.";

// Nothing is lost, so the switch changes at once.
const switching = (name: "pause" | "continue", about: string): Command => ({
  ...{ name, about, answers: noCode, kind: "owner" },
  usage: `ducky ${name} [tasks or code] [--project <name>] [--json]`,
  example: "ducky " + name,
  options: ["json", "project"],
  async run(given, tools) {
    const [role, ...more] = given.values;
    if (more.length || (role && !["tasks", "code"].includes(role)))
      throw wrong("Give one of these services: tasks, code.");
    const ofProject = !!role || given.project !== undefined;
    return confirmed(given, tools, {
      ...{ action: name, needsCode: false },
      input: ofProject ? { service: role ?? true } : {},
      // The planned starts are those of every project, so the folder does not count.
      projectId: ofProject ? undefined : await anyProject(tools.service()),
    });
  },
});

async function anyProject(service: Service) {
  const { value } = await service.read("/api/here", hereAnswer);
  const [first] = value.projects;
  if (first) return first.id;
  throw new Failed(1, noProject);
}

export type Row = ActionList["actions"][number];

// The words that run an action: `do` and its name, its own command, or a word of a group.
const wordsOf = ({ command, name }: Row) =>
  command === "do"
    ? ["do", name]
    : name.startsWith(command + "-")
      ? [command, name.slice(command.length + 1)]
      : [command];

// "folder?" can be left out, and "value..." takes the rest. "bot?..." is both.
const nameOf = (value: string) => value.replace(/\??(\.{3})?$/, "");

const valueText = (value: string) =>
  (value.includes("?") ? `[${nameOf(value)}]` : `<${nameOf(value)}>`) +
  (value.endsWith("...") ? "..." : "");

export const usageOf = (row: Row) =>
  ["ducky", ...wordsOf(row), ...row.values.map(valueText)].join(" ");

export const rowText = (row: Row) =>
  `${usageOf(row)}\n    ${row.about}${row.needsCode ? "" : row.asks ? " It needs a code only for some values." : " It needs no code."}`;

// The words of the command, each under the name that the service gives to its place.
export function wordsFor(
  row: Row,
  words: string[],
): Record<string, string | string[]> {
  const { values } = row;
  const last = values.length - 1;
  const takesRest = values.at(-1)?.endsWith("...");
  if (words.length > values.length && !takesRest)
    throw wrong(`Too many values. Put a text between quotes: ${usageOf(row)}.`);
  const named = takesRest ? words.slice(0, last) : words;
  return {
    ...Object.fromEntries(named.map((word, i) => [nameOf(values[i]), word])),
    ...(takesRest &&
      words.length > last && { [nameOf(values[last])]: words.slice(last) }),
  };
}

// The less used actions, without a command of their own.
const less: Command = {
  name: "do",
  usage:
    "ducky do [action] [values] [--stdin] [--prompts] [--confirm <code>] [--wait] [--project <name>] [--json]",
  about:
    "Does one of the less used actions of the page. Alone, it lists them. With --stdin, it reads the other values as JSON.",
  example: "ducky do tried 42",
  answers:
    "The list of the actions, or the answer of one: what will happen with its code, or one sentence for an action that needs no code.",
  options: [...shared, "prompts", "stdin", "wait"],
  kind: "owner",
  async run(given, tools) {
    const [name, ...words] = given.values;
    const { actions } = await tools
      .service()
      .readOwn("/api/actions", actionList);
    const rows = actions.filter((a) => a.command === "do");
    if (!name)
      return given.json
        ? JSON.stringify({ actions: rows })
        : rows.map(rowText).join("\n");
    const row = rows.find((a) => a.name === name);
    if (!row)
      throw wrong(`There is no action ${clean(name)}. ducky do lists them.`);
    const input = {
      ...wordsFor(row, words),
      ...(given.stdin && (await readFields(tools))),
    };
    return confirmed(given, tools, {
      ...{ action: name, input, needsCode: row.needsCode },
    });
  },
};

const startOptions = [
  ...["account", "after", "bot", "computer", "design", "idea", "merge"],
  ...["model", "note", "pull", "reasoning", "refine", "related", "tool"],
  ...["use", "with", "without"],
] as const satisfies Option[];

function pullIn({ pull }: Given) {
  if (pull === undefined) return;
  const number = pull.replace("#", "");
  if (!/^[1-9]\d{0,9}$/.test(number))
    throw wrong("Give the number of a pull request after --pull.");
  return Number(number);
}

// A name stays as it is, and a path counts from the folder of the terminal.
const folderAt = (value: string, from: string) =>
  /^\.{0,2}\/|^\.{1,2}$/.test(value) ? resolve(from, value) : value;

// What to start on: a task, a pull request or the text of an idea.
function startInput(given: Given) {
  const [task, ...more] = given.values;
  if (more.length) throw wrong("Give one task. Put a text between quotes.");
  if (
    [task, given.pull, given.idea].filter((v) => v !== undefined).length !== 1
  )
    throw wrong("Give one task, or one of --pull and --idea.");
  const pull = pullIn(given);
  if (given.merge && !["me", "ducky"].includes(given.merge))
    throw wrong("Say who merges: --merge me, or --merge ducky.");
  return {
    ...Object.fromEntries(
      startOptions.flatMap((name) =>
        given[name] === undefined ? [] : [[name, given[name]]],
      ),
    ),
    ...(task !== undefined && { task }),
    ...(pull && { pull }),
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
  {
    name: "answer",
    usage:
      "ducky answer <task> [text] [--stdin] [--confirm <code>] [--wait] [--project <name>] [--json]",
    about:
      'Answers the agent of a task, or the questions before a split. Without a text, it shows the questions. With --stdin, it reads JSON with one text for each question: {"answers":["..."]}.',
    example: 'ducky answer 42 "Keep the old name."',
    answers,
    options: [...shared, "stdin", "wait"],
    kind: "owner",
    async run(given, tools) {
      const { task, text } = taskAndText(given, this.example);
      if (given.stdin && text !== undefined)
        throw wrong("Give the text or --stdin, not both.");
      const input = {
        ...(given.stdin && (await readFields(tools))),
        ...{ task, text },
      };
      return confirmed(given, tools, { action: "answer", input });
    },
  },
  follow("approve", {
    about:
      "Approves the design, the split, the plan or the rule that waits for you. Give the task, or the ID that the command shows. With --prompts, it prints the design or the prompts.",
    example: "ducky approve 42",
    ...{ prompts: true, waits: true },
  }),
  follow("refuse", {
    about:
      "Sends a design or a split back with your text, or refuses a plan or a rule.",
    example: 'ducky refuse 42 "Keep one table."',
    ...{ hasText: true, waits: true },
  }),
  {
    name: "plan",
    usage:
      "ducky plan <text> [--prompts] [--confirm <code>] [--project <name>] [--json]",
    about:
      "Asks the Chief of Staff for a plan, in a new conversation. If there is one already, it opens the page.",
    example: 'ducky plan "Prepare the next release."',
    answers,
    options: [...shared, "prompts"],
    kind: "owner",
    async run(given, tools) {
      const [text, ...more] = given.values;
      if (!text || more.length)
        throw wrong("Write what you want, between quotes.");
      return confirmed(given, tools, { action: "plan", input: { text } });
    },
  },
  switching(
    "pause",
    "Pauses the planned starts of every project. With --project, or with tasks or code, pauses that service of the project.",
  ),
  switching("continue", "Turns on again what ducky pause stopped."),
  {
    name: "merge",
    usage:
      "ducky merge <task> | --pull <number> [--confirm <code>] [--project <name>] [--json]",
    about:
      "Merges a pull request, with the way to merge that you used last. It opens the page if somebody outside of the project wrote a part of the work.",
    example: "ducky merge 42",
    answers,
    options: [...shared, "pull"],
    kind: "owner",
    async run(given, tools) {
      const [task, ...more] = given.values;
      const pull = pullIn(given);
      if (more.length || (task === undefined) === (pull === undefined))
        throw wrong("Give one task, or a pull request with --pull.");
      const input = pull === undefined ? { task } : { pull };
      return confirmed(given, tools, { action: "merge", input });
    },
  },
  follow("complete", {
    about:
      "Completes a task that needed no pull request. Your text is the comment that Ducky writes there.",
    example: "ducky complete 42",
    hasText: true,
  }),
  {
    name: "clean",
    usage:
      "ducky clean [folder...] [--confirm <code>] [--project <name>] [--json]",
    about:
      "Removes the worktrees of this project that nobody needs any more, or only those that you name by their folder or their branch.",
    example: "ducky clean",
    answers,
    options: shared,
    kind: "owner",
    run: (given, tools) =>
      confirmed(given, tools, {
        action: "clean",
        input: given.values.length
          ? { folders: given.values.map((f) => folderAt(f, tools.folder)) }
          : {},
      }),
  },
  less,
];
