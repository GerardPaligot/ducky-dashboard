import {
  type Commands,
  type CommandsRequest,
} from "../../../shared/schema/task-commands.ts";
import * as own from "../data/task-commands.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change } from "../state.ts";

const lists = new Map<string, Commands>([[own.commands.id, own.commands]]);

export const commandsOf = (id = "") => lists.get(id);

export const taskCommands: Route[] = [
  {
    method: "GET",
    path: "/api/task-commands",
    answer({ query }) {
      const found = commandsOf(query.get("id") ?? "");
      if (!found) throw new Refusal(404, "These commands are not there.");
      return found;
    },
  },
  {
    method: "POST",
    path: "/api/task-commands",
    answer({ value }: Call<CommandsRequest>) {
      const { confirmed: _, id = crypto.randomUUID(), ...rest } = value;
      const old = lists.get(id);
      if (old?.revision !== rest.revision)
        throw new Refusal(409, "These commands changed. Open the form again.");
      if (rest.done && !rest.done.includes("$1"))
        throw new Refusal(
          400,
          "Mark as done must use `$1`, the ID of the task.",
        );
      const revision = (old?.revision ?? 0) + 1;
      const confirmedAt = new Date().toISOString();
      const saved: Commands = { ...rest, id, revision, confirmedAt };
      lists.set(id, saved);
      if (!old)
        change((data) => ({
          ...data,
          tasks: [...data.tasks, ...own.tasksOfList(saved)],
        }));
      return { id, revision };
    },
  },
  // Nothing runs. Each command gives the same sample.
  {
    method: "POST",
    path: "/api/task-commands/try",
    answer: () => own.sample,
  },
];
