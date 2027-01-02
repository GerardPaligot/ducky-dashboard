// The task lists that a command of the owner reads. The owner reads each command completely
// before the code, so the code says that they did.
import { z } from "zod";
import { taskServices } from "../../services/index.ts";
import { changeLine } from "../../shared/allowed.ts";
import { text } from "../../shared/schema/basics.ts";
import {
  commandsRequest,
  tried,
  writerNames,
  type Commands,
} from "../../shared/schema/task-commands.ts";
import { defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { digest } from "../roadmaps-shape.ts";
import { lookAgain, lookAt, lookFor, seenOf } from "../setup/again.ts";
import { named } from "./common.ts";
import { madeDraft, wrong } from "./doing.ts";

const ofDucky = { command: "list", place: "ducky", needsCode: true } as const;

const path = "/api/task-commands";

const find = ({ taskCommands }: Context, wanted: string) =>
  named(taskCommands.all(), wanted, "list");

const { done, list, name, writers } = commandsRequest.shape;

type Chosen = Pick<Commands, "name" | "list" | "done" | "writers">;

const chosenOf = ({ done, list, name, writers }: Chosen) => ({
  ...{ name, list, writers, done },
});

export const markOf = (chosen: Chosen) =>
  digest(JSON.stringify(Object.entries(chosenOf(chosen)).sort()));

// Each line of a command has its own line, so nothing of it is hidden.
const commandLines = (title: string, command?: string) =>
  command === undefined
    ? [title + ": none"]
    : [title + ":", ...command.split(/\r?\n/).map((line) => "  " + line)];

const shownOf = ({ done, list, writers }: Chosen) => [
  ...commandLines("Lists the tasks", list),
  ...commandLines("Marks a task as done", done),
  "Who can write in this list: " + writerNames[writers],
];

const rights = () => {
  const words = taskServices().flatMap(({ commands }) => commands ?? [])[0];
  return words ? [words.rights] : [];
};

const fields = {
  ...{ list: list.optional(), writers: writers.optional() },
  done: done.or(z.null()),
};

const give =
  'Give the command with --stdin, such as {"list":"<command>","done":"<command> \\"$1\\"","writers":"me"}.';

const add = defineShared({
  ...{ ...ofDucky, name: "list-add", path, values: ["name"] },
  about:
    "Adds a task list that your own command reads. --stdin takes list, done and writers.",
  input: z.strictObject({ name, ...fields }),
  async draft(_, __, { done, list, name, writers = "others" }) {
    if (!list) throw wrong(give);
    const chosen = { name, list, writers, ...(done && { done }) };
    return madeDraft(path, {
      request: { ...chosen, confirmed: true },
      title: `Adds the list ${name}.`,
      ...{ lines: shownOf(chosen), warnings: rights() },
      seen: lookFor({ digest: markOf(chosen) }),
      ...{ target: "new list " + name, done: `Added the list ${name}.` },
    });
  },
  // The store makes its ID.
  happened: lookAt(
    z.object({ digest: text }),
    ({ taskCommands }, { digest }, { takenAt }) =>
      taskCommands
        .all()
        .some(
          (one) =>
            markOf(one) === digest &&
            !!one.confirmedAt &&
            !!takenAt &&
            one.confirmedAt >= takenAt,
        )
        ? "done"
        : "nothing",
  ),
  result(_, answer): Record<string, string> {
    const { data } = z.object({ id: text }).safeParse(answer?.body);
    return data ? { list: data.id } : {};
  },
});

// An unconfirmed one runs nothing, so the same commands again change something.
const keptOf = (one?: Commands) =>
  one && { ...chosenOf(one), isConfirmed: !!one.confirmedAt };

const change = defineShared({
  ...{ ...ofDucky, name: "list-change", path, values: ["saved"] },
  about:
    "Changes one of your lists. --stdin takes name, list, done and writers, and null as done removes it.",
  input: z.strictObject({ saved: text, name: name.optional(), ...fields }),
  async draft(ducky, _, { done, list, name, saved, writers }) {
    const now = find(ducky, saved);
    const next = {
      ...{ name: name ?? now.name, list: list ?? now.list },
      writers: writers ?? now.writers,
      ...(done !== null && { done: done ?? now.done }),
    };
    return madeDraft(path, {
      request: {
        ...{ ...next, id: now.id, revision: now.revision },
        confirmed: true,
      },
      title: `Changes the list ${now.name}.`,
      lines: [
        ...(next.name === now.name
          ? []
          : [changeLine("Name", now.name, next.name)]),
        ...shownOf(next),
      ],
      warnings: rights(),
      seen: seenOf({ id: now.id }, keptOf(now), {
        ...{ ...chosenOf(next), isConfirmed: true },
      }),
      ...{ target: "list " + now.id, done: `Changed the list ${next.name}.` },
    });
  },
  happened: lookAgain(z.object({ id: text }), ({ taskCommands }, { id }) =>
    keptOf(taskCommands.get(id)),
  ),
});

const tryIt = defineShared({
  ...{ ...ofDucky, name: "list-try", path: path + "/try" },
  about:
    "Runs the command of one of your lists once, and shows its first tasks. --stdin can give another command as list.",
  values: ["saved?"],
  input: z.strictObject({ saved: text.optional(), list: list.optional() }),
  async draft(ducky, _, { list, saved }) {
    const command =
      list ?? (saved === undefined ? undefined : find(ducky, saved).list);
    if (!command) throw wrong("Name one of your lists. " + give);
    return madeDraft(path + "/try", {
      request: { list: command, confirmed: true },
      title: "Runs this command once.",
      ...{
        lines: commandLines("Lists the tasks", command),
        warnings: rights(),
      },
      ...{ target: "try a list", done: "The command ran." },
    });
  },
  once({ body }) {
    const { data } = tried.safeParse(body);
    if (!data) return;
    const { count, skipped, tasks } = data;
    return {
      text: [
        count === 1 ? "1 task" : `${count} tasks`,
        ...tasks.map(({ id, title }) => `${id}: ${title}`),
        ...(skipped.count
          ? [
              skipped.count === 1
                ? "1 line was not understood:"
                : `${skipped.count} lines were not understood:`,
              ...skipped.reasons,
            ]
          : []),
      ].join("\n"),
    };
  },
  // It saves nothing, so nobody knows if the command ran.
  happened: async () => undefined,
});

export const listActions: Action[] = [add, change, tryIt];
