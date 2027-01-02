// The commands for the setup of Ducky: its projects, bots, teams, computers and settings. The
// service decides every value and every text. Here, they are only asked for and printed.
import { resolve } from "node:path";
import { allowedText } from "../shared/allowed.ts";
import { actionList } from "../shared/schema/confirmations.ts";
import {
  setupAnswer,
  type SetupPart,
  type SetupRow,
  type SetupSection,
  type SetupValue,
} from "../shared/schema/setup.ts";
import { type Given, type Option } from "./arguments.ts";
import { type Command, type Own } from "./commands.ts";
import { confirmed } from "./confirm.ts";
import { readFields } from "./input.ts";
import { findProject, projectHere, SeveralHere } from "./project.ts";
import { Failed, Refused } from "./service.ts";
import { clean } from "./clean.ts";
import { rowText as actionText, usageOf, wordsFor, type Row } from "./work.ts";

const wrong = (sentence: string) => new Failed(2, sentence);

const wordOf = (value: SetupValue) =>
  Array.isArray(value)
    ? value.map(clean).join(", ") || "none"
    : clean(value) || "none";

// A text with several lines keeps them, such as the instructions of a bot.
const valueText = (value: SetupValue) =>
  typeof value === "string" && value.trim().includes("\n")
    ? value
        .trim()
        .split(/\r?\n/)
        .map((line) => "\n      " + clean(line))
        .join("")
    : " " + wordOf(value);

function rowText({ allowed, change, first, key, name, value }: SetupRow) {
  // Only what a command can name.
  const shown = allowed || first !== undefined ? clean(key) + "  " : "";
  return [
    `  ${shown}${clean(name)}:${valueText(value)}`,
    ...(first === undefined ? [] : ["      Default: " + wordOf(first)]),
    ...(allowed ? ["      Allowed: " + clean(allowedText(allowed))] : []),
    ...(change === undefined ? [] : ["      Change: " + clean(change)]),
  ].join("\n");
}

const sectionText = ({ note, rows, title }: SetupSection) =>
  [
    ...(title ? [clean(title)] : []),
    ...(note ? ["  " + clean(note)] : []),
    ...rows.map(rowText),
  ].join("\n");

type Scope = { project?: string; team?: string };

// What a group is about: nothing, or the project and the team of the command.
type Near = (given: Given, tools: Own) => Promise<Scope>;

const ofDucky: Near = async ({ project, team }) => {
  if (project !== undefined || team !== undefined)
    throw wrong("This is for all of Ducky, so leave out --project and --team.");
  return {};
};

const ofProject: Near = async (given, tools) => ({
  project: (await findProject(tools.service(), given, tools)).id,
});

const nearProject: Near = async (given, tools) => ({
  project: (await projectHere(tools.service(), given, tools))?.id,
});

export const placeNear: Near = async (given, tools) => {
  const { project, team } = given;
  if (team === undefined) return nearProject(given, tools);
  if (project !== undefined) throw wrong("Give --project or --team, not both.");
  return { team };
};

// For what also has something to say without a project. `several` lists those of the folder,
// when the owner has to choose one for the rest.
async function placeOrDucky(
  near: Near,
  given: Given,
  tools: Own,
): Promise<{ scope: Scope; several?: SeveralHere }> {
  try {
    return { scope: await near(given, tools) };
  } catch (error) {
    if (error instanceof SeveralHere) return { scope: {}, several: error };
    throw error;
  }
}

// Where an action counts, as its row says. Undefined lets the command find the project.
async function placeOf({ name, place }: Row, given: Given, tools: Own) {
  if (place === "project" && given.team === undefined) return undefined;
  const near = place === "team" ? placeNear : ofDucky;
  // Only the service knows if a setting is of a project.
  const { scope } =
    name === "set"
      ? await placeOrDucky(near, given, tools)
      : { scope: await near(given, tools) };
  return scope.project ?? null;
}

// The options that are values of an action.
const choices = [
  "computer",
  "team",
  "tool",
  "where",
] as const satisfies Option[];

const actionOptions: Option[] = ["confirm", "json", "prompts", "stdin"];

const actionUsage = "[--stdin] [--prompts] [--confirm <code>]";

const actionsFor = async (tools: Own, command: string) =>
  (await tools.service().readOwn("/api/actions", actionList)).actions.filter(
    (a) => a.command === command,
  );

// Does one action, or shows it with its code.
async function change(given: Given, tools: Own, row: Row, words: string[]) {
  const input = {
    ...wordsFor(row, words),
    ...Object.fromEntries(
      choices.flatMap((name) =>
        given[name] === undefined ? [] : [[name, given[name]]],
      ),
    ),
    ...(given.stdin &&
      (row.name === "set"
        ? { json: await readFields(tools) }
        : await readFields(tools))),
  };
  // A folder of this terminal, and not one of another computer.
  if (row.name === "project-add" && typeof input.folder === "string")
    if (given.computer === undefined && !input.folder.startsWith("~"))
      input.folder = resolve(tools.folder, input.folder);
  return confirmed(given, tools, {
    ...{ action: row.name, input, needsCode: row.needsCode },
    projectId: await placeOf(row, given, tools),
  });
}

async function shown(
  given: Given,
  tools: Own,
  part: SetupPart,
  asked: Scope & { name?: string },
) {
  const query = new URLSearchParams(
    Object.entries(asked).filter(([, value]) => value !== undefined),
  );
  const answer = await tools
    .service()
    .readOwn(`/api/setup/${part}?${query}`, setupAnswer);
  return given.json
    ? JSON.stringify(answer)
    : [clean(answer.title), ...answer.sections.map(sectionText)].join("\n\n");
}

// The same where a project only adds something.
async function shownAnyway(
  given: Given,
  tools: Own,
  part: SetupPart,
  near: Near,
  name?: string,
) {
  const { scope, several } = await placeOrDucky(near, given, tools);
  if (!several) return shown(given, tools, part, { ...scope, name });
  const text = await shown(given, tools, part, { name }).catch((error) => {
    // What the owner named can be of a project.
    throw error instanceof Refused ? several : error;
  });
  return given.json
    ? text
    : `${text}\n\nWithout what only a project has. ${several.message}`;
}

const jsonAnswer =
  "Each value, with its default and what is allowed. With --json, the same as JSON.";

type Group = {
  name: string;
  part: SetupPart;
  about: string;
  // One of its things, for the example.
  one: string;
  near: Near;
  options: Option[];
  // The options that only its actions take.
  takes?: Option[];
  // It has nothing to show by its name.
  single?: true;
};

const groups: Group[] = [
  {
    ...{ name: "project", part: "projects", one: "App", near: ofDucky },
    ...{ about: "Shows the projects, or one of them.", options: [] },
    takes: ["computer", "project", "tool"],
  },
  {
    ...{ name: "bot", part: "bots", one: "Reviewer", near: placeNear },
    about: "Shows the bots of a project or a team, or the fields of one.",
    options: ["project", "team"],
    takes: ["tool", "where"],
  },
  {
    ...{ name: "team", part: "teams", one: '"My team"', near: ofDucky },
    ...{ about: "Shows the teams, or one of them.", options: [] },
    takes: ["project"],
  },
  {
    ...{ name: "computer", part: "computers", one: "Studio", near: ofDucky },
    ...{ about: "Shows your other computers, or one of them.", options: [] },
    takes: ["computer"],
  },
  {
    ...{ name: "device", part: "devices", one: "iPhone", near: ofDucky },
    ...{ about: "Shows the paired devices, or one of them.", options: [] },
  },
  {
    ...{ name: "account", part: "accounts", one: "work", near: nearProject },
    about: "Shows the accounts of each tool, or one of them.",
    options: ["project"],
    takes: ["tool"],
  },
  {
    ...{ name: "list", part: "lists", one: "Chores", near: ofDucky },
    about: "Shows the task lists that your own commands read, or one of them.",
    options: [],
  },
  {
    ...{ name: "update", part: "update", one: "install", near: ofDucky },
    about: "Shows the version of Ducky, and the one that you can install.",
    ...{ options: [], single: true },
  },
];

const scopeUsage = (options: Option[]) =>
  options
    .filter((o) => o === "project" || o === "team")
    .map((o) => `--${o} <name>`)
    .join(" | ");

const usageFor = (words: string, options: Option[]) =>
  [
    "ducky " + words,
    ...(scopeUsage(options) ? [`[${scopeUsage(options)}]`] : []),
    "[--json]",
  ].join(" ");

const group = ({
  near,
  one,
  options,
  part,
  single,
  takes = [],
  ...rest
}: Group): Command => ({
  ...rest,
  about: `${rest.about} With another word, changes them: ducky ${rest.name} help lists the words.`,
  usage: `${usageFor(`${rest.name} [${single ? "" : "show <name> | "}<action>${single ? "" : " <values>"}]`, options)}
      ${[...takes.map((o) => `[--${o} <${o === "where" ? "here or team" : o}>]`), actionUsage].join(" ")}`,
  example: `ducky ${rest.name} ${single ? one : "show " + one}`,
  answers: jsonAnswer,
  options: [...new Set([...actionOptions, ...options, ...takes])],
  kind: "owner",
  async run(given, tools) {
    const [word, ...words] = given.values;
    if (word !== undefined && (single || word !== "show")) {
      const rows = await actionsFor(tools, rest.name);
      if (word === "help") return rows.map(actionText).join("\n");
      const row = rows.find((a) => a.name === `${rest.name}-${word}`);
      if (row) return change(given, tools, row, words);
      throw wrong(
        `There is no ${clean(word)} here. Write one of these: ${[...new Set([this.example, ...rows.map(usageOf)])].join(", ")}.`,
      );
    }
    if (given.confirm || given.stdin)
      throw wrong("This only shows values, so it takes no such option.");
    const [name, ...more] = words;
    if (word && (name === undefined || more.length))
      throw wrong(`Give one name, such as ${this.example}.`);
    return shownAnyway(given, tools, part, near, name);
  },
});

function nothing({ values }: Given) {
  if (values.length)
    throw wrong("This command takes no value. ducky help shows its options.");
}

export const setupCommands: Command[] = [
  {
    name: "settings",
    usage: usageFor("settings [group]", ["project", "team"]),
    about:
      "Shows each setting of this project or of a team, and those of Ducky. With a group, only that one.",
    example: "ducky settings limits",
    answers: jsonAnswer,
    options: ["json", "project", "team"],
    kind: "owner",
    async run(given, tools) {
      const [name, ...more] = given.values;
      if (more.length) throw wrong("Give one group, or none for all of them.");
      return shownAnyway(given, tools, "settings", placeNear, name);
    },
  },
  {
    name: "set",
    usage: `${usageFor("set <setting> <value>", ["project", "team"])} [--where here | team] ${actionUsage}`,
    about:
      "Changes one setting. Ducky shows a code first when the change gives a right, spends more or removes something.",
    example: "ducky set project.computer here",
    answers:
      "The value before and after. With a code, what will happen and the command that does it.",
    options: [...actionOptions, "project", "team", "where"],
    kind: "owner",
    async run(given, tools) {
      const [row] = await actionsFor(tools, "set");
      return change(given, tools, row, given.values);
    },
  },
  ...groups.map(group),
  {
    name: "learned",
    usage: usageFor("learned", ["project"]),
    about:
      "Shows the rules, the principles and the goals of this project, and the proposals with the command that decides about each one.",
    example: "ducky learned",
    answers: jsonAnswer,
    options: ["json", "project"],
    kind: "owner",
    async run(given, tools) {
      nothing(given);
      return shown(given, tools, "learned", await ofProject(given, tools));
    },
  },
];
