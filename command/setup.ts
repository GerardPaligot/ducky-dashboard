// The commands for the setup of Ducky: its projects, bots, teams, computers and settings. The
// service decides every value and every text. Here, they are only asked for and printed.
import {
  setupAnswer,
  type Allowed,
  type SetupPart,
  type SetupRow,
  type SetupSection,
  type SetupValue,
} from "../shared/schema/setup.ts";
import { type Given, type Option } from "./arguments.ts";
import { type Command, type Own } from "./commands.ts";
import { findProject, projectHere } from "./project.ts";
import { Failed } from "./service.ts";
import { clean } from "./text.ts";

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

const choiceText = ({ name, value }: { name: string; value: string }) =>
  name.toLowerCase() === value.toLowerCase()
    ? clean(value)
    : `${clean(value)} (${clean(name)})`;

export function allowedText(allowed: Allowed): string {
  switch (allowed.kind) {
    case "choice":
      return allowed.of.map(choiceText).join(", ") || "none";
    case "number":
      return [`${allowed.min} to ${allowed.max}`, ...(allowed.words ?? [])]
        .map(clean)
        .join(", ");
    case "list":
      return (
        `up to ${allowed.most}` +
        (allowed.of ? ` of ${allowed.of.map(clean).join(", ") || "none"}` : "")
      );
    case "text":
      return allowed.form
        ? clean(allowed.form)
        : `a text of up to ${allowed.most} characters`;
  }
}

function rowText({ allowed, change, first, key, name, value }: SetupRow) {
  // Only what a command can name.
  const shown = allowed || first !== undefined ? clean(key) + "  " : "";
  return [
    `  ${shown}${clean(name)}:${valueText(value)}`,
    ...(first === undefined ? [] : ["      Default: " + wordOf(first)]),
    ...(allowed ? ["      Allowed: " + allowedText(allowed)] : []),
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

const ofDucky: Near = async () => ({});

const ofProject: Near = async (given, tools) => ({
  project: (await findProject(tools.service(), given, tools)).id,
});

const nearProject: Near = async (given, tools) => ({
  project: (await projectHere(tools.service(), given, tools))?.id,
});

const nearTeam: Near = async (given, tools) => {
  const { project, team } = given;
  if (team === undefined) return nearProject(given, tools);
  if (project !== undefined) throw wrong("Give --project or --team, not both.");
  return { team };
};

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
};

const groups: Group[] = [
  {
    ...{ name: "project", part: "projects", one: "App", near: ofDucky },
    ...{ about: "Shows the projects, or one of them.", options: [] },
  },
  {
    ...{ name: "bot", part: "bots", one: "Reviewer", near: nearTeam },
    about: "Shows the bots of a project or a team, or the fields of one.",
    options: ["project", "team"],
  },
  {
    ...{ name: "team", part: "teams", one: '"My team"', near: ofDucky },
    ...{ about: "Shows the teams, or one of them.", options: [] },
  },
  {
    ...{ name: "computer", part: "computers", one: "Studio", near: ofDucky },
    ...{ about: "Shows your other computers, or one of them.", options: [] },
  },
  {
    ...{ name: "device", part: "devices", one: "iPhone", near: ofDucky },
    ...{ about: "Shows the paired devices, or one of them.", options: [] },
  },
  {
    ...{ name: "account", part: "accounts", one: "work", near: nearProject },
    about: "Shows the accounts of each tool, or one of them.",
    options: ["project"],
  },
  {
    ...{ name: "list", part: "lists", one: "Chores", near: ofDucky },
    about: "Shows the task lists that your own commands read, or one of them.",
    options: [],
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

const group = ({ near, one, options, part, ...rest }: Group): Command => ({
  ...rest,
  usage: usageFor(`${rest.name} [show <name>]`, options),
  example: `ducky ${rest.name} show ${one}`,
  answers: jsonAnswer,
  options: ["json", ...options],
  kind: "owner",
  async run(given, tools) {
    const [word, name, ...more] = given.values;
    if (word !== undefined && word !== "show")
      throw wrong(
        `There is no ${clean(word)} here. Write ducky ${rest.name}, or ducky ${rest.name} show <name>.`,
      );
    if (word && (name === undefined || more.length))
      throw wrong(`Give one name, such as ${this.example}.`);
    return shown(given, tools, part, { ...(await near(given, tools)), name });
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
      const near = await nearTeam(given, tools);
      return shown(given, tools, "settings", { ...near, name });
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
  {
    name: "update",
    usage: usageFor("update", []),
    about: "Shows the version of Ducky, and the one that you can install.",
    example: "ducky update",
    answers: jsonAnswer,
    options: ["json"],
    kind: "owner",
    async run(given, tools) {
      nothing(given);
      return shown(given, tools, "update", {});
    },
  },
];
