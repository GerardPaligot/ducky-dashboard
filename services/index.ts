import { asana } from "./asana/index.ts";
import type { Service } from "./contract.ts";
import { github } from "./github/index.ts";
import { mylist } from "./mylist/index.ts";
import { none } from "./none/index.ts";
import { orca } from "./orca/index.ts";
import { paseo } from "./paseo/index.ts";

// Every service. To add one: its folder, and one line here. The page shows them in this
// order.
export const services: Service[] = [
  asana, //
  github,
  paseo,
  orca,
  mylist,
];

type Named = Pick<Service, "command" | "folder" | "name">;

// The services of a role, made once because every task and pull request asks. The first call
// makes the list, so a test can add a service before.
const doing = <T extends object>(
  words: (service: Service) => T | undefined,
) => {
  let all: readonly (T & Named)[] | undefined;
  return () =>
    (all ??= services.flatMap((service) => {
      const { command, folder, name } = service;
      const own = words(service);
      return own ? [{ ...own, command, folder, name }] : [];
    }));
};

export const agentServices = doing((s) => s.agents);
export const taskServices = doing((s) => s.tasks);
export const codeServices = doing((s) => s.code);

export type Code = ReturnType<typeof codeServices>[number];

// Those that a project can have, with what stands for no service. For what reads or checks
// one project, never for a choice or a sentence.
const { command, folder, name } = none;
const withoutList = { ...none.tasks!, command, folder, name };
const withoutCode = { ...none.code!, command, folder, name };
export const everyTasks = () => [...taskServices(), withoutList];

// What the page shows of each service, in the order of the roles. A service with two roles has
// two entries. `errors` is the key of its failed reads.
export const shownServices = () => [
  ...agentServices().map(({ id, name }) => ({ id, errors: id, label: name })),
  ...taskServices().map(({ errors, id, label }) => ({ id, errors, label })),
  ...codeServices().map(({ errors, id, name }) => ({
    ...{ id, errors, label: name },
  })),
];

const known = <T>(found: T | undefined, what: string): T => {
  if (!found) throw Error("No service has " + what);
  return found;
};

export const toolOf = (id: string) =>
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
export const tasksOf = (id: string) =>
  known(
    everyTasks().find((s) => s.owns(id)),
    "this task",
  );

// The service of the list of a project.
export const tasksIn = ({ tracker }: { tracker: string }) =>
  known(
    everyTasks().find((s) => s.tracker === tracker),
    "this list",
  );

// The service that has a repository, by the form of its name.
export const codeOf = (repository = "") =>
  known(
    [...codeServices(), withoutCode].find((s) => s.owns(repository)),
    "this repository",
  );

const joined = (all: readonly { name: string }[]) =>
  all.map((s) => s.name).join(" or ");

// Names a service in a sentence: the one of a repository, or every one, such as "GitHub".
export const codeName = (repository?: string) =>
  repository === undefined ? joined(codeServices()) : codeOf(repository).name;

// What Ducky can complete itself, such as "GitHub issue".
export const closedNames = () =>
  taskServices()
    .filter((s) => s.completes)
    .map((s) => `${s.name} ${s.words.noun}`)
    .join(" or ");

// The services of tasks that a text names. The lists of the owner are only among them for who
// can meet one, so that the texts of everybody else name nothing that they do not use.
export const namedTasks = (ownLists = false) =>
  taskServices().filter((s) => ownLists || !s.commands);

// Those whose tasks nothing outside may show.
export const privateServices = (ownLists?: boolean) =>
  namedTasks(ownLists).filter((s) => s.private);

// The same in a sentence, such as "Asana".
export const privateNames = (ownLists?: boolean) =>
  joined(privateServices(ownLists));
