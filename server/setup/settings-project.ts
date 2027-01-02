// The settings of one linked project: its services, where it runs, and what another command
// changes.
import { taskServices, tasksIn } from "../../services/index.ts";
import { computerOf, hereIn } from "../../shared/places.ts";
import { compassPaths } from "../../shared/schema/compass.ts";
import { startsAfter } from "../../shared/schema/garden.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { settingNames } from "../../shared/setting-names.ts";
import { hasCode, hasList } from "../../shared/tasks.ts";
import { type Context } from "../context.ts";
import { runsOn } from "../located.ts";
import { Refusal } from "../refusal.ts";
import {
  choice,
  none,
  onOff,
  switched,
  type At,
  type Setting,
} from "./setting.ts";

// This computer, among those where a project can run.
export const here = "here";

export const projectAt = ({ project }: Pick<At, "project">) => {
  if (project) return project;
  throw new Refusal(403, "This project is not in Ducky.");
};

export const computerName = ({ services }: Context, id: string) =>
  services.computers?.nameOf(id) ?? id;

// How the owner writes a task list, as Ducky stores it.
const listForms = () =>
  taskServices().flatMap(({ commands, lists, tracker }) =>
    lists
      ? Object.keys(lists.kinds).map((kind) => `${tracker}:${kind}:<ID>`)
      : tracker + (commands ? ":<ID>" : ""),
  );

const ofProject = {
  ...({ group: "project", place: "project", inFile: false } as const),
};

const services: Setting[] = [
  {
    ...{ ...ofProject, key: "project.tools", name: "Agents" },
    allowed: () => ({
      ...{ kind: "list", most: orchestratorId.options.length },
      of: orchestratorId.options,
    }),
    // Without a choice, every tool that has the folder.
    read: (at) => projectAt(at).services.agents.tools ?? orchestratorId.options,
  },
  {
    ...{ ...ofProject, key: "project.tasks", name: "Tasks" },
    allowed: () => ({
      ...{ kind: "text", most: 300 },
      form: [...listForms(), none].join(", "),
    }),
    read(at) {
      const project = projectAt(at);
      const { tasks } = project;
      return hasList(project) ? tasksIn(tasks).toText(tasks) : none;
    },
  },
  {
    ...{ ...ofProject, key: "project.code", name: "Code" },
    allowed: () =>
      choice({ origin: "The repository of its folder", [none]: "None" }),
    read: (at) => (hasCode(projectAt(at)) ? "origin" : none),
  },
  {
    ...{ ...ofProject, key: "project.computer", name: settingNames.computer },
    first: here,
    allowed: ({ ducky, sourceId }) =>
      choice({
        ...(!computerOf(sourceId) && { [here]: hereIn() }),
        ...Object.fromEntries(
          ducky.projects
            .checkoutsOf(sourceId)
            .map(({ computer }) => computerName(ducky, computer))
            .map((name) => [name, name]),
        ),
      }),
    read({ ducky, sourceId }) {
      const { computer } = runsOn(ducky.projects, { sourceId });
      return computer ? computerName(ducky, computer) : here;
    },
  },
];

// What a command of #319 changes already.
const changedElsewhere: Setting[] = [
  {
    ...{ ...ofProject, key: "project.star", name: "Star" },
    ...{ changedBy: "ducky do star <on or off>", first: "off" },
    allowed: () => switched(),
    read: (at) => onOff(at.ducky.stars.list().includes(projectAt(at).id)),
  },
  {
    ...{ ...ofProject, key: "project.paused", name: "Paused services" },
    changedBy: "ducky pause <tasks or code>, or ducky continue",
    first: [],
    allowed: () => ({ kind: "list", most: 2, of: ["tasks", "code"] }),
    read(at) {
      const { code, tasks } = projectAt(at).services;
      return [
        ...(tasks.pausedAt ? ["tasks"] : []),
        ...(code.pausedAt ? ["code"] : []),
      ];
    },
  },
  {
    ...{ key: "learned.weekly", name: "Learn from the reviews every week" },
    ...{ group: "learned", place: "project", inFile: false },
    ...{ changedBy: "ducky do weekly <on or off>", first: "off" },
    allowed: () => switched(),
    read: (at) => onOff(at.ducky.lessons.weekly().includes(projectAt(at).id)),
  },
  {
    ...{ key: "learned.cleanups", name: "Merges before a look for cleanups" },
    ...{ group: "learned", place: "project", inFile: false },
    ...{ changedBy: "ducky do garden-starts <number or never>" },
    first: "never",
    allowed: () => ({
      ...{ kind: "number", min: startsAfter.least, max: startsAfter.most },
      words: ["never"],
    }),
    read: (at) =>
      String(
        at.ducky.garden.starts().find((s) => s.projectId === projectAt(at).id)
          ?.after ?? "never",
      ),
  },
  {
    ...{ key: "learned.files", name: "Files of the principles and goals" },
    ...{ group: "learned", place: "project", inFile: false },
    changedBy: "ducky do compass-paths <principles> <goals>",
    first: [compassPaths.principles, compassPaths.goals],
    allowed: () => ({ kind: "list", most: 2 }),
    read(at) {
      const { goals, principles } = at.ducky.compass.pathsOf(projectAt(at).id);
      return [principles, goals];
    },
  },
  {
    ...{ key: "learned.paused-bots", name: "Paused bots with a job of yours" },
    ...{ group: "learned", place: "project", inFile: false },
    ...{ changedBy: "ducky do own-pause <bot> <on or off>", first: [] },
    allowed: ({ places, sourceId }) => {
      const of = places.bots
        .filter((b) => b.job && !b.deleted && b.sourceId === sourceId)
        .map((b) => b.name);
      return { kind: "list", most: of.length, of };
    },
    read: ({ ducky, places, sourceId }) =>
      places.bots
        .filter(
          (b) =>
            !b.deleted &&
            b.sourceId === sourceId &&
            ducky.ownBots.paused().includes(b.id),
        )
        .map((b) => b.name),
  },
];

export const projectSettings = [...services, ...changedElsewhere];
