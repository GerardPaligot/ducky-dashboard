import { asana } from "./asana/index.ts";
import type { CrashesWords, Service, TasksWords } from "./contract.ts";
import { github } from "./github/index.ts";
import { playConsole } from "./play-console/index.ts";

// Every service. To add one: its folder, and one line here. The page shows them in this
// order.
export const services: Service[] = [
  asana, //
  github,
  playConsole,
];

type Tasks = TasksWords & Pick<Service, "folder" | "home" | "name">;

export const taskServices = (): Tasks[] =>
  services.flatMap(({ folder, home, name, tasks }) =>
    tasks ? [{ ...tasks, folder, home, name }] : [],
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

// The service that has the crashes of an app, by the form of its ID.
export const crashesOf = (app: string): Crashes =>
  known(
    crashServices().find((s) => s.isApp(app)),
    "this app",
  );
