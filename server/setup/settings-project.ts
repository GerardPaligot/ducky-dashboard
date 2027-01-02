// The settings of one linked project: its services, where it runs, and what another command
// changes.
import { taskServices, tasksIn } from "../../services/index.ts";
import { folderRepository } from "../../services/none/index.ts";
import { computerOf, hereIn } from "../../shared/places.ts";
import { compassPaths } from "../../shared/schema/compass.ts";
import { startsAfter } from "../../shared/schema/garden.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  type ChosenServices,
  type ServicesRequest,
} from "../../shared/schema/services.ts";
import { taskSource, type TaskSource } from "../../shared/schema/tasks.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import { settingNames } from "../../shared/setting-names.ts";
import { hasCode, hasList, withoutList } from "../../shared/tasks.ts";
import { type Context } from "../context.ts";
import { runsOn } from "../located.ts";
import { whyMisplaced } from "../project-services.ts";
import { Refusal } from "../refusal.ts";
import { folderAt } from "./folder.ts";
import {
  choice,
  none,
  onOff,
  switched,
  wordIn,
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

// The text of a task list, as `listForms` shows it.
export function listFrom(text: string, sourceId: string): TaskSource {
  if (text.toLowerCase() === none) return withoutList(sourceId);
  const [tracker, ...parts] = text.split(":");
  const service = taskServices().find((s) => s.tracker === tracker);
  const { data } = taskSource.safeParse(service?.fromText(parts));
  if (data && tasksIn(data).toText(data) === text) return data;
  throw new Refusal(
    409,
    `Ducky cannot read the task list ${text}. Allowed: ${[...listForms(), none].join(", ")}.`,
  );
}

export const textOfList = (project: Pick<DuckyProject, "tasks">) =>
  hasList(project) ? tasksIn(project.tasks).toText(project.tasks) : none;

// All services go in one request, so what does not change goes as it is.
async function withServices(at: At, change: Partial<ChosenServices>) {
  const project = projectAt(at);
  const { agents } = project.services;
  // A project from before the services has every tool that knows its folder.
  const tools =
    change.tools ??
    agents.tools ??
    (await folderAt(at.ducky, project.sourceId)).tools
      .filter((t) => t.known)
      .map((t) => t.id);
  return {
    path: "/api/projects/services",
    request: {
      ...{ projectId: project.id, tools, tasks: project.tasks },
      ...(!hasCode(project) && { code: none }),
      ...change,
    } satisfies ServicesRequest,
  };
}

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
    request: (at, value) =>
      withServices(at, {
        tools: orchestratorId.options.filter((id) => value.includes(id)),
      }),
    asks(_, before, after) {
      const left = orchestratorId.options.filter(
        (id) => before.includes(id) && !after.includes(id),
      );
      return left.length
        ? `The agents at work in ${left.map((id) => orchestratorNames[id]).join(" and ")} stay on the page until they end. Bots and planned agents that use it need another tool.`
        : undefined;
    },
    partly: true,
  },
  {
    ...{ ...ofProject, key: "project.tasks", name: "Tasks" },
    allowed: () => ({
      ...{ kind: "text", most: 300 },
      form: [...listForms(), none].join(", "),
    }),
    read: (at) => textOfList(projectAt(at)),
    normal: ({ sourceId }, value) =>
      textOfList({ tasks: listFrom(wordIn(value), sourceId) }),
    request(at, value) {
      const { repository, sourceId } = projectAt(at);
      const tasks = listFrom(wordIn(value), sourceId);
      const problem = whyMisplaced(sourceId, repository, tasks);
      if (problem) throw new Refusal(409, problem);
      return withServices(at, { tasks });
    },
    asks: (_, before) =>
      before === none
        ? undefined
        : "The project leaves its task list. Its bots, workflow, history and worktrees stay.",
    partly: true,
  },
  {
    ...{ ...ofProject, key: "project.code", name: "Code" },
    allowed: () =>
      choice({ origin: "The repository of its folder", [none]: "None" }),
    read: (at) => (hasCode(projectAt(at)) ? "origin" : none),
    request(at, value) {
      const { repository, sourceId, tasks } = projectAt(at);
      const code = value === none ? none : undefined;
      const problem = whyMisplaced(
        sourceId,
        code ? folderRepository(sourceId) : repository,
        tasks,
      );
      if (code && problem) throw new Refusal(409, problem);
      return withServices(at, { code });
    },
    asks: (_, __, after) =>
      after === none
        ? "Every project of this folder gets this choice. The work ends on its own branch, without a pull request and without CI."
        : undefined,
    partly: true,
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
    request({ ducky, sourceId }, value) {
      const found = ducky.projects
        .checkoutsOf(sourceId)
        .find(({ computer }) => computerName(ducky, computer) === value);
      return {
        path: "/api/computers/runs-on",
        request: { sourceId, computer: found?.computer },
      };
    },
    asks: (_, __, after) =>
      `The new work of this project starts on ${after === here ? hereIn() : wordIn(after)}.`,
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
