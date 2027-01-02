import { cannotTell, type Signs } from "../shared/caller.ts";
import { commandVersion } from "../shared/command-version.ts";
import { projectHash } from "../shared/page-address.ts";
import { eventSaved } from "../shared/schema/events.ts";
import { linkAnswer, relayKind } from "../shared/schema/relay.ts";
import { needsAnswer, taskAnswer, workAnswer } from "./answers.ts";
import { readArguments, type Given, type Option } from "./arguments.ts";
import { notJson, readInput } from "./input.ts";
import { findProject, taskIn, type Place } from "./project.ts";
import { runCommand } from "./run.ts";
import { Failed, Refused, type Asking, type Service } from "./service.ts";
import { setup } from "./setup-file.ts";
import { setupCommands } from "./setup.ts";
import { showCommand } from "./show.ts";
import { workCommands } from "./work.ts";
import { needsText, statusText, tasksText, taskText } from "./text.ts";

// What a command uses of the computer, so that a test can replace it.
export type Tools = Place & {
  // Only opened when it is used.
  service(asking: Asking): Service;
  // Which agent runs the command.
  signs(): Promise<Signs>;
  // Does nothing where no browser can open.
  openLink(url: string): void;
  // Whether the owner reads and writes in a terminal.
  terminal: boolean;
  // Prints a text before the end of the command.
  say(text: string): void;
  // The answer of the owner, or nothing once the input ended.
  ask(question: string): Promise<string | undefined>;
  pause(milliseconds: number): Promise<void>;
  // The whole standard input, or more than the limit of it.
  input(most: number): Promise<Buffer>;
};

// The same for one command, whose name and agent go with each request. A key file takes the
// place of the one of the variables.
export type Own = Omit<Tools, "service" | "signs"> & {
  // The name of the command and what the owner wrote after it.
  words: string[];
  service(keyFile?: string): Service;
};

// What to print as it is. With 3, nobody knows yet if it worked.
export type Output = { body: Buffer | string; code: 0 | 1 | 3 };

export type Command = {
  name: string;
  usage: string;
  about: string;
  example: string;
  // What it prints.
  answers: string;
  options: Option[];
  // Options end at the first value, because a text follows it.
  text?: true;
  // Who can use it: everybody, a bot with its key, or the owner. The service decides it again
  // for each request, so nothing else is needed there.
  kind: "reads" | "job" | "owner";
  // It changes this computer without a request to Ducky, so the command asks first.
  local?: true;
  // Gives what to print.
  run(given: Given, tools: Own): Promise<string | Output>;
};

const clock = (time: string) =>
  new Date(time).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const wrong = (sentence: string) => new Failed(2, sentence);

function noValues({ values }: Given) {
  if (values.length)
    throw wrong("This command takes no value. ducky help shows its options.");
}

// The end of an address: the project of the folder, the one that is named, or every one.
async function scopeOf(given: Given, tools: Own) {
  noValues(given);
  if (!given.all) {
    const { id } = await findProject(tools.service(), given, tools);
    return "?project=" + encodeURIComponent(id);
  }
  if (given.project !== undefined)
    throw wrong("Give --project or --all, not both.");
  return "";
}

const isNumber = (value: string) => /^#?\d+$/.test(value);

// The address of a task, by its number in the project or by its whole ID.
async function taskPath(given: Given, tools: Own) {
  const [wanted, ...more] = given.values;
  if (!wanted || more.length)
    throw wrong("Give the number of one task, such as 42.");
  const service = tools.service();
  const pathOf = (id: string, project?: string) =>
    `/api/work/${encodeURIComponent(id)}` +
    (project ? "?project=" + encodeURIComponent(project) : "");
  if (!isNumber(wanted)) {
    const project =
      given.project === undefined
        ? undefined
        : await findProject(service, given, tools);
    return pathOf(wanted, project?.id);
  }
  const project = await findProject(service, given, tools);
  return pathOf(await taskIn(service, project, wanted), project.id);
}

// Only loaded when it is used, because it needs more of the folder of Ducky than its code, such
// as the built page. So the installed command, which is one file, does not have it.
async function inFolder<Part>(name: string, load: () => Promise<Part>) {
  try {
    return await load();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND")
      throw error;
    throw new Failed(
      1,
      `Run this in the folder of Ducky, after npm ci: npm run --silent ducky -- ${name}`,
    );
  }
}

const loadJoin = (name: "join" | "leave") =>
  inFolder(name, () => import("./join.ts"));

const overLimit =
  "Ducky has 20 events of this type in this hour, so it only counted this one.";

export const commands: Command[] = [
  {
    name: "status",
    usage: "ducky status [--project <name> | --all] [--json]",
    about: "Says what needs you, what runs and what comes next.",
    example: "ducky status --all",
    answers: "With --json, the answers of needs and of tasks.",
    options: ["all", "json", "project"],
    kind: "reads",
    async run(given, tools) {
      const scope = await scopeOf(given, tools);
      const service = tools.service();
      const [needs, work] = await Promise.all([
        service.read("/api/needs" + scope, needsAnswer),
        service.read("/api/work" + scope, workAnswer),
      ]);
      return given.json
        ? `{"needs":${needs.raw},"work":${work.raw}}`
        : statusText(needs.value, work.value);
    },
  },
  {
    name: "needs",
    usage: "ducky needs [--project <name> | --all] [--json]",
    about: "Lists what waits for you, with the reason and since when.",
    example: "ducky needs",
    answers: "With --json, the answer of /api/needs.",
    options: ["all", "json", "project"],
    kind: "reads",
    async run(given, tools) {
      const scope = await scopeOf(given, tools);
      const { raw, value } = await tools
        .service()
        .read("/api/needs" + scope, needsAnswer);
      return given.json ? raw : needsText(value);
    },
  },
  {
    name: "tasks",
    usage: "ducky tasks [--project <name> | --all] [--json]",
    about: "Lists the open tasks with their state.",
    example: "ducky tasks --project App",
    answers: "With --json, the answer of /api/work.",
    options: ["all", "json", "project"],
    kind: "reads",
    async run(given, tools) {
      const scope = await scopeOf(given, tools);
      const { raw, value } = await tools
        .service()
        .read("/api/work" + scope, workAnswer);
      return given.json ? raw : tasksText(value);
    },
  },
  {
    name: "task",
    usage: "ducky task <number> [--project <name>] [--json]",
    about: "Shows one task with its steps, its agents and its last report.",
    example: "ducky task 42",
    answers: "With --json, the answer of /api/work/<task>.",
    options: ["json", "project"],
    kind: "reads",
    async run(given, tools) {
      const path = await taskPath(given, tools);
      const { raw, value } = await tools.service().read(path, taskAnswer);
      return given.json ? raw : taskText(value);
    },
  },
  {
    name: "open",
    usage: "ducky open <number> [--project <name>]",
    about: "Opens one task on the page.",
    example: "ducky open 42",
    answers: "The link of the task.",
    options: ["project"],
    kind: "reads",
    async run(given, tools) {
      const path = await taskPath(given, tools);
      const service = tools.service();
      const { value } = await service.read(path, taskAnswer);
      if (!value.project)
        throw new Failed(1, "This task is in no project, so it has no page.");
      const hash = projectHash(value.project.id, { taskId: value.id });
      const link = `${service.address}/${hash}`;
      tools.openLink(link);
      return link;
    },
  },
  ...workCommands,
  ...[runCommand, showCommand],
  ...setupCommands,
  setup,
  {
    name: "event",
    usage: "ducky event [--project <name>] [--stdin] <type> [text]",
    about:
      "Tells a project that something happened. The text has 10 KB at most. Alone, it starts nothing.",
    example: 'ducky event deploy.failed "The release 1.4 did not start."',
    answers: "One sentence: saved, or only counted.",
    options: ["project", "stdin"],
    text: true,
    kind: "owner",
    async run(given, tools) {
      const [type, text, ...more] = given.values;
      if (!type) throw wrong("Give the type of the event: deploy.failed.");
      if (more.length) throw wrong("Put the text between quotes.");
      if (given.stdin && text !== undefined)
        throw wrong("Give the text or --stdin, not both.");
      const input = given.stdin ? await readInput(tools) : undefined;
      const service = tools.service();
      const { id, name } = await findProject(service, given, tools);
      const { counted } = await service.change(
        "/api/events",
        { project: id, type, text: input?.toString("utf8") ?? text },
        eventSaved,
      );
      return counted ? overLimit : `Ducky saved the event in ${name}.`;
    },
  },
  {
    name: "pair",
    usage: "ducky pair <use|run>",
    about:
      "Prints a link that pairs one computer: use for one that uses Ducky, run for one that runs its agents.",
    example: "ducky pair run",
    answers: "The link, and until when it works.",
    options: [],
    kind: "owner",
    async run({ values }, tools) {
      const kind = relayKind.safeParse(values[0]);
      if (!kind.success || values.length !== 1)
        throw wrong(
          "Say what the other computer does: ducky pair use, or ducky pair run.",
        );
      const { link, expiresAt } = await tools
        .service()
        .change("/api/relay/link", { kind: kind.data }, linkAnswer);
      return `${link}\n\nIt works once, until ${clock(expiresAt)}. Who has it can pair in place of your computer, so send it in a private way, and never open it in a browser.`;
    },
  },
  {
    name: "ask",
    usage: "ducky ask <path> [--send] --key <file>",
    about:
      "For an agent: asks Ducky with the key in a file. With --send, it sends the JSON of its standard input.",
    example: "ducky ask /api/check --key <file>",
    answers: "The answer as it came, also a refusal, which ends with 1.",
    options: ["key", "send"],
    kind: "job",
    async run(given, tools) {
      const [path, ...more] = given.values;
      if (!path || more.length) throw wrong("Give one path, such as /api/end.");
      const service = tools.service(given.key);
      if (!service.hasKey)
        throw wrong(
          "Give the file of a key with --key, because only an agent uses this command.",
        );
      let body: Buffer | undefined;
      if (given.send) {
        body = await readInput(tools);
        try {
          JSON.parse(body.toString("utf8"));
        } catch {
          throw wrong(notJson);
        }
      }
      const { bytes, status } = await service.ask(path, body);
      return { body: bytes, code: status === 200 ? 0 : 1 };
    },
  },
  {
    name: "help",
    usage: "ducky help",
    about: "Prints this list.",
    example: "ducky help",
    answers: "Every command, with an example.",
    options: [],
    kind: "reads",
    run: async () => help(),
  },
  {
    name: "version",
    usage: "ducky version",
    about: "Prints the version of the command. It does not need Ducky.",
    example: "ducky version",
    answers: "One number.",
    options: [],
    kind: "reads",
    run: async () => String(commandVersion),
  },
  {
    name: "dashboard",
    usage: "ducky dashboard",
    about:
      "Serves the page until you stop it with Ctrl+C. Ducky has a service for this, so use it only for a page of its own: DUCKY_PORT gives its port, and DUCKY_DB the Ducky that it shows.",
    example: "ducky dashboard",
    answers: "The address of the page, once it is there.",
    options: [],
    kind: "owner",
    local: true,
    async run(given) {
      noValues(given);
      await inFolder("dashboard", () => import("./dashboard/index.ts"));
      // It stays open. What it starts ends this process when it cannot.
      return new Promise<never>(() => {});
    },
  },
  {
    name: "join",
    usage: "ducky join [link]",
    about:
      "Lets the Ducky of a link run agents on this computer. Without the link, it asks for it, or installs the service of a paired computer again.",
    example: "ducky join",
    answers: "One sentence, once its service runs.",
    options: [],
    kind: "owner",
    local: true,
    async run({ values }) {
      const { join, partsHere } = await loadJoin("join");
      return join(values, partsHere());
    },
  },
  {
    name: "leave",
    usage: "ducky leave",
    about: "Ends what ducky join began on this computer.",
    example: "ducky leave",
    answers: "One sentence, with what goes on there.",
    options: [],
    kind: "owner",
    local: true,
    async run({ values }) {
      const { leave, partsHere } = await loadJoin("leave");
      return leave(values, partsHere());
    },
  },
];

const help = () =>
  [
    "Commands of Ducky:",
    ...commands.map(
      ({ about, answers, example, kind, usage }) =>
        `\n  ${usage}\n    ${about}${kind === "reads" ? "" : " It changes Ducky."}\n    Answer: ${answers}\n    Example: ${example}`,
    ),
    "\nWithout --project, it uses the project of this folder.",
    "It ends with 0 when it worked, 1 when Ducky refused or did not answer, 2 when the command is wrong, and 3 when nobody knows yet if it worked. Then run the same command again.",
  ].join("\n");

// What the owner can only do on the page for now.
const actions = new Set([
  ...["launch", "cancel", "accept", "review", "publish"],
  ...["add", "create", "new", "remove", "delete", "close", "done"],
  ...["send", "assign"],
]);

// Ducky says if the agent around the command is one of its bots. Without an agent, nothing asks
// it, because these commands also work without Ducky.
async function mayChangeHere(signs: Signs, service: () => Service) {
  if (!signs.agents.length && !signs.unclear) return;
  try {
    await service().mayAct();
  } catch (error) {
    throw error instanceof Refused ? error : new Failed(1, cannotTell);
  }
}

export async function run([name = "help", ...rest]: string[], tools: Tools) {
  const known = ["--help", "-h"].includes(name) ? "help" : name;
  const command = commands.find((c) => c.name === known);
  if (!command)
    throw wrong(
      actions.has(name)
        ? "The command cannot do this yet, so use the page of Ducky."
        : "There is no such command. ducky help lists them.",
    );
  const given = readArguments(rest, command);
  let read: Promise<Signs> | undefined;
  const signs = () => (read ??= tools.signs());
  const service = (keyFile?: string) =>
    tools.service({ keyFile, signs, action: command.name });
  if (command.local) await mayChangeHere(await signs(), service);
  return command.run(given, { ...tools, service, words: [known, ...rest] });
}
