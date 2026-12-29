import { z } from "zod";
import type { TaskSource } from "../../shared/schema/tasks.ts";
import type { Service } from "../contract.ts";

const kind = z.enum(["project", "task"]);

export type AsanaKind = z.infer<typeof kind>;

export type AsanaTasks = { tracker: "asana"; kind: AsanaKind; id: string };

export const asanaTasks: z.ZodType<AsanaTasks> = z.strictObject({
  tracker: z.literal("asana"),
  kind,
  id: z.string().regex(/^\d{1,32}$/),
});

const isTask = (source: TaskSource) => source.kind === "task";

export const listKey = ({ id, kind }: Pick<TaskSource, "id" | "kind">) =>
  kind + ":" + id;

const link = ({ id, ...source }: TaskSource) =>
  isTask(source)
    ? { label: "Asana parent task", url: "https://app.asana.com/0/0/" + id }
    : {
        label: "Asana project",
        url: "https://app.asana.com/0/" + id + "/list",
      };

const read = (id: string) => "Read Asana task " + id + " with asana-cli.";

export const asana: Service = {
  folder: "asana",
  name: "Asana",
  command: "asana-cli",
  access: "Check asana-cli and its Keychain access.",
  runs: (command) => command.endsWith("/asana-agent"),
  says: { absent: /Asana API returned HTTP 40[34]\b/i },
  tasks: {
    ...{ id: "asana", label: "Asana", errors: "asana", tracker: "asana" },
    home: "https://app.asana.com/",
    source: asanaTasks,
    toText: (source) => ["asana", listKey(source)].join(":"),
    fromText: ([kind, id]) => ({ tracker: "asana", kind, id }),
    // Its IDs are numbers, without a name in front.
    owns: (id) => !/[:#]/.test(id),
    isId: (id) => /^\d{1,32}$/.test(id),
    references(text) {
      const urls =
        /https:\/\/app\.asana\.com\/(?:\d+\/\d+\/(?:project\/\d+\/)?task\/|0\/\d+\/)(\d+)\b/gi;
      return [...new Set(Array.from(text.matchAll(urls), (match) => match[1]))];
    },
    agentLabel: "asana",
    keyOf: ({ tasks }) => listKey(tasks),
    holds: (task, { tasks }) =>
      [
        task.id,
        task.parentId,
        ...(task.projects ?? []).map((p) => p.id),
      ].includes(tasks.id),
    isParent: (source, taskId) =>
      isTask(source) && (taskId === undefined || source.id === taskId),
    suits: (repository) => /^duckduckgo\//i.test(repository),
    private: {
      site: "app.asana.com",
      link: /\bapp\.asana\.com\b|\basana:\/\//i,
      id: /\d{12,}/,
    },
    lists: {
      label: "Asana project or parent task",
      hint: "Search projects by name or paste a project or task URL or ID.",
      placeholder: "Project name, Asana URL or ID…",
      invalidQuery: "Enter a project name, Asana URL or ID.",
      what: "an Asana project or parent task",
      invalid:
        "Check the link. Paste an Asana project or task URL or a numeric ID.",
      unknown:
        "No match. Check the ID or link and your access to this Asana workspace.",
      kinds: { project: "Project", task: "Parent task" },
    },
    taken: {
      chosen: "This Asana source is already linked in this project.",
      linked: "This Asana project or task already has a workspace binding.",
    },
    words: {
      link: ({ tasks }) => link(tasks),
      label: (id) => "Asana " + id,
      name: (id) => "Asana task #" + id,
      noun: "task",
      shows:
        "Section headings and Meta work hidden · Links among the 50 latest open repository PRs",
      untitled: "Asana task",
    },
    prompts: {
      read,
      instruction: read,
      partial: "Asana was not read completely, so tasks can be missing or old.",
      where: ({ tasks }) =>
        `The tasks of this project are the ${isTask(tasks) ? "subtasks of the Asana task" : "tasks of the Asana project"} at ${link(tasks).url}. Read them with asana-cli`,
      link: (id) => "Asana: https://app.asana.com/0/0/" + id,
    },
  },
};
