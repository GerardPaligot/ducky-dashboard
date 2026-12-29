import { asana } from "./asana/index.ts";
import type { Service, TasksWords } from "./contract.ts";
import { github } from "./github/index.ts";

// Every service. To add one: its folder, and one line here. The page shows them in this
// order.
export const services: Service[] = [
  asana, //
  github,
];

type Tasks = TasksWords & Pick<Service, "folder" | "home" | "name">;

export const taskServices = (): Tasks[] =>
  services.flatMap(({ folder, home, name, tasks }) =>
    tasks ? [{ ...tasks, folder, home, name }] : [],
  );

const known = <T>(found: T | undefined, what: string): T => {
  if (!found) throw Error("No service has " + what);
  return found;
};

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
