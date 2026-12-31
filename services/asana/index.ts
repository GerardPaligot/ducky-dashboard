import { z } from "zod";
import type { TaskSource } from "../../shared/schema/tasks.ts";
import type { Service } from "../contract.ts";
import { wayOf } from "../ways.ts";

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

const command = "asana-cli";

const way = () => wayOf("asana");

const onlyRead =
  "Only read Asana, unless the owner asked you for a change there.";

function read(id: string) {
  const now = way();
  switch (now.kind) {
    case "launcher":
      return `Read Asana task ${id} with ${now.skill}.`;
    case "public":
      return `Read Asana task ${id} with the command \`${command}\`, such as \`${command} tasks get --task ${id}\`. ${onlyRead}`;
    case "unknown":
      return `Do not read Asana task ${id}: Ducky cannot read its settings, so it does not know how. Tell the owner.`;
  }
}

function where(tasks: TaskSource) {
  const start = `The tasks of this project are the ${isTask(tasks) ? "subtasks of the Asana task" : "tasks of the Asana project"} at ${link(tasks).url}.`;
  const now = way();
  switch (now.kind) {
    case "launcher":
      return `${start} Read them with ${now.skill}`;
    case "public":
      return `${start} ${onlyRead} Read them with the command \`${command}\``;
    case "unknown":
      return `${start} ${onlyRead} Ducky cannot read its settings, so ask the owner how to read them`;
  }
}

export const asana: Service = {
  folder: "asana",
  name: "Asana",
  command,
  get access() {
    return way().kind === "launcher"
      ? "Check asana-cli and its Keychain access."
      : "Set ASANA_ACCESS_TOKEN with export in the profile of your shell, such as ~/.zshrc. If your Asana config names another variable, set that one. Its name must start with ASANA_. Ducky reads it again by itself.";
  },
  get missing() {
    return way().kind === "launcher"
      ? "The Asana launcher was not found. Restore it, or choose another one with npm run setup."
      : "The command asana-cli was not found. Install it with npm install --global @asana-api/cli.";
  },
  runs: (name) => name === command,
  launcher: {
    usual: {
      command: "~/.agents/skills/asana-cli/scripts/asana-agent",
      skill: "asana-cli",
    },
    variables: { prefix: "ASANA_", token: "ASANA_ACCESS_TOKEN" },
  },
  says: {
    signedOut: /MISSING_CREDENTIAL/,
    absent: /Asana API returned HTTP 40[34]\b/i,
  },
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
      places: "Asana workspace",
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
      where: ({ tasks }) => where(tasks),
      link: (id) => "Asana: https://app.asana.com/0/0/" + id,
      // An address would tie the pull request to the whole task.
      partOf: () => "",
    },
  },
};
