import { asana } from "./asana/index.ts";
import type {
  AgentsWords,
  CodeWords,
  CrashesWords,
  Service,
  TasksWords,
} from "./contract.ts";
import { github } from "./github/index.ts";
import { orca } from "./orca/index.ts";
import { paseo } from "./paseo/index.ts";
import { playConsole } from "./play-console/index.ts";

// Every service. To add one: its folder, and one line here. The page shows them in this
// order.
export const services: Service[] = [
  asana, //
  github,
  playConsole,
  paseo,
  orca,
];

type Agents = AgentsWords & Pick<Service, "folder" | "name">;

export const agentServices = (): Agents[] =>
  services.flatMap(({ agents, folder, name }) =>
    agents ? [{ ...agents, folder, name }] : [],
  );

type Tasks = TasksWords & Pick<Service, "folder" | "name">;

export const taskServices = (): Tasks[] =>
  services.flatMap(({ folder, name, tasks }) =>
    tasks ? [{ ...tasks, folder, name }] : [],
  );

export type Code = CodeWords & Pick<Service, "command" | "folder" | "name">;

export const codeServices = (): Code[] =>
  services.flatMap(({ code, command, folder, name }) =>
    code ? [{ ...code, command, folder, name }] : [],
  );

type Crashes = CrashesWords & Pick<Service, "folder" | "name">;

export const crashServices = (): Crashes[] =>
  services.flatMap(({ crashes, folder, name }) =>
    crashes ? [{ ...crashes, folder, name }] : [],
  );

const known = <T>(found: T | undefined, what: string): T => {
  if (!found) throw Error("No service has " + what);
  return found;
};

export const toolOf = (id: string): Agents =>
  known(
    agentServices().find((s) => s.id === id),
    "these agents",
  );

// The tool that everything is from that Ducky stored before it knew a second one.
export const firstTool = () => agentServices().find((s) => s.first)!.id;

// Every agent tool in a sentence, such as "Paseo or Orca".
export const toolNames = (word: "and" | "or") =>
  agentServices()
    .map((s) => s.name)
    .join(` ${word} `);

// The service of a task, by the form of its ID.
export const tasksOf = (id: string): Tasks =>
  known(
    taskServices().find((s) => s.owns(id)),
    "this task",
  );

// The service of the list of a project.
export const tasksIn = ({ tracker }: { tracker: string }): Tasks =>
  known(
    taskServices().find((s) => s.tracker === tracker),
    "this list",
  );

// The service that has a repository, by the form of its name.
export const codeOf = (repository = ""): Code =>
  known(
    codeServices().find((s) => s.owns(repository)),
    "this repository",
  );

const joined = (all: { name: string }[]) => all.map((s) => s.name).join(" or ");

// Names a service in a sentence: the one of a repository, or every one, such as "GitHub".
export const codeName = (repository?: string) =>
  repository === undefined ? joined(codeServices()) : codeOf(repository).name;

// What Ducky can complete itself, such as "GitHub issue".
export const closedNames = () =>
  taskServices()
    .filter((s) => s.completes)
    .map((s) => `${s.name} ${s.words.noun}`)
    .join(" or ");

// The services whose tasks nothing outside may show, such as "Asana".
export const privateNames = () =>
  joined(taskServices().filter((s) => s.private));

// The service that has the crashes of an app, by the form of its ID.
export const crashesOf = (app: string): Crashes =>
  known(
    crashServices().find((s) => s.isApp(app)),
    "this app",
  );
