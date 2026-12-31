import { z } from "zod";
import type { Service } from "../contract.ts";

// A task list of the owner, from any place. Ducky knows only two commands: one prints the
// tasks, and one marks a task as done.

const tracker = "mylist";

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";

// The ID of a task in its own list. It becomes an argument of a command, so it never begins as
// an option or leads out of a folder.
const own = String.raw`[A-Za-z0-9_#](?:[A-Za-z0-9\-._/#:]*[A-Za-z0-9_#\-])?`;

export const mostId = 128;

const ownForm = RegExp(`^${own}$`);

export const isOwnId = (id: string) =>
  id.length <= mostId &&
  !/[\r\n]/.test(id) &&
  ownForm.test(id) &&
  !id.split("/").includes("..");

const idForm = RegExp(`^${tracker}:(${uuid}):(.+)$`);

// The list of a task and its ID there. Undefined for any other text.
export function partsOf(id: string) {
  const [, list, own] = id.match(idForm) ?? [];
  return own !== undefined && isOwnId(own) ? { list, own } : undefined;
}

export const idOf = (list: string, own: string) => `${tracker}:${list}:${own}`;

const line =
  '{"id":"12","title":"Fix the total","text":"The total is wrong.","state":"open","url":"https://example.com/12","labels":["bug"],"assignee":"Sam","blockedBy":["9"],"changedAt":"2026-01-31T09:00:00Z"}';

const forBot = `Write one or two commands that connect my task list to Ducky.

The first command lists the tasks. It prints one JSON object on each line, and nothing else:
${line}
- Only "id" and "title" are needed. Leave out each field that my list does not have. Never invent one.
- "id" has letters, numbers and - _ . / # : only, at most ${mostId} characters. It begins with a letter, a number, _ or #, and does not end with . / or :. It stays the same for the same task.
- "title" has at most 500 characters, "text" 19,000 and "url" 2,000. "state" is "open" or "done". "labels" has at most 20 texts. "blockedBy" has the IDs of the tasks that must be done first, and [] when there are none. Ducky must find each of them in the list: keep it there with "state":"done" when it is done, or leave it out of "blockedBy". "changedAt" is an ISO date with a time zone.
- It prints at most 1,000 tasks and 2 MB, in 20 seconds. No task at all is a good answer.

The second command marks one task as done. \`$1\` is the ID, as one argument: always write it as "$1". It changes only this task, and fails when it cannot find it.

Both run with /bin/sh in my home folder. They end with the exit code 0 only when they worked. Print errors to stderr, without a secret.
Keep the program outside every project, because a bot can change a file there. A program that needs a token reads it itself: Ducky gives it none.
Test the first command, then give me the exact commands to paste into Ducky.`;

export const mylist: Service = {
  folder: "mylist",
  name: "My own list",
  command: "mylist",
  access: "Check the commands of your list in the services of the project.",
  runs: (command) => command === "mylist",
  tasks: {
    ...{ id: "mylist", label: "My own list", errors: "mylist", tracker },
    home: "",
    source: z.strictObject({
      tracker: z.literal(tracker),
      id: z.string().regex(RegExp(`^${uuid}$`)),
    }),
    toText: ({ id }) => `${tracker}:${id}`,
    fromText: ([id]) => ({ tracker, id }),
    owns: (id) => id.startsWith(tracker + ":"),
    isId: (id) => !!partsOf(id),
    references(text) {
      const found = text.matchAll(RegExp(`\\b${tracker}:${uuid}:${own}`, "g"));
      return [...new Set(Array.from(found, ([id]) => id))].filter(
        (id) => !!partsOf(id),
      );
    },
    keyOf: ({ tasks }) => `${tracker}:${tasks.id}`,
    holds: ({ id }, { tasks }) => partsOf(id)?.list === tasks.id,
    private: {
      site: "your own list",
      link: /\bmylist:[0-9a-f-]{36}:/i,
      id: /\bmylist:[0-9a-f-]{36}:/i,
    },
    commands: {
      label: "Name of the list",
      hint: "Ducky runs your command to read the tasks, every 5 minutes at most.",
      line,
      forBot,
      rights:
        "I read these commands. They run on this computer with my rights, also when I am not here.",
    },
    readEvery: 300,
    taken: {
      chosen: "This list is already linked in this project.",
      linked: "This list already has a project.",
    },
    words: {
      link: () => ({ label: "My own list", url: "" }),
      label: (id) => partsOf(id)?.own ?? id,
      name: (id) => partsOf(id)?.own ?? id,
      noun: "task",
      shows: "What your command lists",
      untitled: "Task",
    },
    prompts: {
      read: (id) =>
        `The text of task ${id} is at the end of this message. No command reads it.`,
      instruction: (id) =>
        `The text of task ${id} is at the end of this message. No command reads it. Implement the task and verify the result.`,
      partial:
        "The list of the owner was not read completely, so tasks can be missing or old.",
      where: () =>
        "The tasks of this project come from a command of the owner. Ducky gives you the tasks. Do not look for the command",
      link: (id) => "Task: " + id,
      partOf: () => "",
    },
  },
};
