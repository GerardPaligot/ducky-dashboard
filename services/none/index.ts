import { z } from "zod";
import type { Service } from "../contract.ts";

// What a project has in place of a service that the owner left out. It is no service: the
// list of the services never has it, so no page offers it and no sentence names it. Only what
// looks for the service of one project finds it.

const inFolder = "folder:";
const written = "work:";
const tracker = "written";

// The name of a repository that only this Mac knows is the path of its main checkout.
export const folderRepository = (root: string) => inFolder + root;

// That path, or the name on the code service.
export const homeOf = (repository: string) =>
  repository.startsWith(inFolder)
    ? repository.slice(inFolder.length)
    : repository;

// The tasks of a project without a list: what the owner writes for each piece of work.
export const writtenIn = (root: string) => ({ tracker, id: root });

export const workId = (id: string) => written + id;

const unknown = (): never => {
  throw Error("This project has no code service");
};

export const none: Service = {
  folder: "none",
  name: "None",
  command: "",
  access: "",
  runs: () => false,
  tasks: {
    ...{ id: "noTasks", label: "None", home: "", errors: "noTasks", tracker },
    own: true,
    source: z.strictObject({
      tracker: z.literal(tracker),
      id: z.string().min(1).max(4096),
    }),
    toText: ({ id }) => `${tracker}:${id}`,
    fromText: (parts) => ({ tracker, id: parts.join(":") }),
    owns: (id) => id.startsWith(written),
    isId: (id) =>
      z.uuid().safeParse(id.slice(written.length)).success &&
      id.startsWith(written),
    references: () => [],
    keyOf: ({ tasks }) => `${tracker}:${tasks.id}`,
    holds: ({ projects }, { tasks }) =>
      !!projects?.some((p) => p.id === tasks.id),
    taken: {
      chosen: "This folder already has a project without a task list.",
      linked: "This folder already has a project without a task list.",
    },
    words: {
      link: () => ({ label: "No task list", url: "" }),
      label: () => "Your text",
      name: () => "Work without a task list",
      shows: "What you wrote for each agent",
      noun: "work",
      untitled: "Work",
    },
    prompts: {
      // `shared/tasks.ts` puts the text itself in the first prompt of each agent.
      read: () => "The goal of this work is in the first message of its agent.",
      instruction: () => "Implement the task and verify the result.",
      partial: "Ducky could not read the work of this project.",
      where: () =>
        "This project has no task list. Its owner writes the goal of each piece of work in Ducky",
      link: () => "",
      partOf: () => "",
    },
  },
  code: {
    ...{ id: "noCode", errors: "noCode", account: "noCode", home: "" },
    none: true,
    owns: (repository) => repository.startsWith(inFolder),
    isRepository: (repository) => repository.length > inFolder.length,
    atRemote: () => undefined,
    ownerOf: () => "",
    url: () => "",
    commitUrl: () => "",
    fileUrl: () => "",
    pull: {
      url: () => "",
      isUrl: () => false,
      repositoryOf: () => undefined,
      references: () => [],
      isIn: () => false,
      comment: () => "",
      review: () => "",
    },
    guarded: "",
    // No prompt of such a project asks for one.
    commands: {
      account: "",
      openFrom: () => "",
      defaultBranch: () => "",
      conflicts: { command: "", unknown: "" },
      review: unknown,
      ownComments: unknown,
      personComments: unknown,
      paginate: "",
    },
  },
};
