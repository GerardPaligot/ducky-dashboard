// The projects of Ducky: to add one, to remove one and to bring one to another computer.
import { z } from "zod";
import { agentServices, codeName, tasksIn } from "../../services/index.ts";
import {
  addingFor,
  chosenTasks,
  firstTools,
  firstTracker,
  homeFor,
  isAlone,
  leavingWords,
  movedWords,
  nameFor,
  newWorkspace,
  silentTool,
  type Tools,
  type Workspace,
} from "../../shared/add-project.ts";
import { chooseTools } from "../../shared/services.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { pathOf } from "../../shared/places.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import {
  hasCode,
  sameSource,
  shortName,
  sourceLink,
  type Tracker,
} from "../../shared/tasks.ts";
import { teamNameOf } from "../../shared/team.ts";
import { define, defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { noOrigin } from "../folders.ts";
import { type Answer } from "../route.ts";
import { lookAt, lookFor } from "../setup/again.ts";
import { folderAt } from "../setup/folder.ts";
import {
  computerName,
  listFrom,
  textOfList,
} from "../setup/settings-project.ts";
import { placesOf } from "../team.ts";
import { named } from "./common.ts";
import { madeDraft, quoted, wrong } from "./doing.ts";

const tool = z.union([orchestratorId, z.literal("none")]);

const choices = {
  folder: text.min(1).max(4096),
  computer: text.optional(),
  // One tool, or several with `tools`.
  tool: tool.optional(),
  tools: z.array(orchestratorId).min(1).optional(),
  // As `ducky settings project` shows it. "later" adds only the folder.
  tasks: text.max(4096).optional(),
  code: z.enum(["origin", "none"]).optional(),
  // The main checkout, a new worktree, or the name of one that is there.
  workspace: text.optional(),
  // The name of the new worktree.
  name: text.optional(),
};

type Input = z.infer<z.ZodObject<typeof choices>>;

const stdin = (field: string, example: string) =>
  `Give it with --stdin, such as {"${field}":${JSON.stringify(example)}}.`;

// The tools that the owner named, or undefined.
function toolsGiven({ tool, tools }: Input): Tools | undefined {
  if (tool && tools) throw wrong("Give --tool or tools, not both.");
  return tool === "none" ? tool : tool ? [tool] : tools;
}

function workspaceGiven(
  { name, workspace = name === undefined ? "main" : "new" }: Input,
  folder: FolderCheck,
): { placed: Workspace; workspace?: string } {
  if (workspace === "main" || workspace === "new") return { placed: workspace };
  const { id } = named(folder.workspaces, workspace, "workspace");
  return id === folder.id
    ? { placed: "main" }
    : { placed: "existing", workspace: id };
}

// The task list that the owner named, or the one that the page suggests.
function tasksGiven(
  given: string | undefined,
  folder: FolderCheck,
  first: Tracker | "none",
): { tracker: Tracker | "none"; tasks?: TaskSource } {
  if (given === undefined) {
    const tasks =
      first === "none" ? undefined : chosenTasks(first, undefined, folder.id);
    return { tracker: first, tasks };
  }
  if (given.toLowerCase() === "later") return { tracker: "none" };
  const tasks = listFrom(given, folder.id);
  return { tracker: tasks.tracker, tasks };
}

function projectIn({ body }: Answer) {
  const { data } = z
    .object({ project: z.object({ id: text }) })
    .safeParse(body);
  return data?.project.id;
}

const added = z.object({ sourceId: resourceId, list: text.optional() });

const add = defineShared<Input>({
  ...{ name: "project-add", command: "project", needsCode: true },
  ...{ place: "ducky", path: "/api/projects", values: ["folder"] },
  about:
    "Adds a folder, with what the page suggests. --tool names its agent tool. --stdin takes tools, tasks, code, workspace and name.",
  input: z.strictObject(choices),
  async draft(ducky, _, input) {
    const { projects, services } = ducky;
    const computer =
      input.computer === undefined
        ? undefined
        : named(services.computers?.saved() ?? [], input.computer, "computer")
            .id;
    const folder = await folderAt(ducky, input.folder, computer);
    const { links, repository } = folder;
    if (input.code === "origin" && !repository) throw wrong(noOrigin());
    const code =
      !!repository && (input.code ? input.code === "origin" : !isAlone(folder));
    const wanted = toolsGiven(input) ?? firstTools(folder, ([one]) => one);
    const { tasks, tracker } = tasksGiven(
      ...([input.tasks, folder] as const),
      firstTracker(folder, code, projects.list()),
    );
    const service = tracker === "none" ? undefined : tasksIn({ tracker });
    if (service && !tasks)
      throw wrong(
        `Choose ${service.lists?.what ?? "its task list"}. ${stdin("tasks", `${tracker}:${Object.keys(service.lists?.kinds ?? {})[0] ?? "<ID>"}:<ID>`)} With "later", Ducky adds only the folder.`,
      );
    const plan = addingFor({
      ...{ code, folder, tasks, tracker, wanted },
      ...workspaceGiven(input, folder),
      name: input.name ?? nameFor(folder),
      toolFor: ([one]) => one ?? orchestratorId.options[0],
    });
    const { adding, builder, conflict, idle, own, place, silent } = plan;
    if (conflict) throw wrong(conflict);
    const [late] = silent;
    if (late) throw wrong(silentTool(late.problem, orchestratorNames[late.id]));
    if (!idle && !plan.usable.length)
      throw wrong(`${chooseTools()} Give it with --tool.`);
    if (!plan.isReady())
      throw wrong(
        "This folder is already in Ducky, so name what to add. " +
          stdin("tasks", "none"),
      );
    const toolNames = (ids: typeof own) =>
      ids.map((id) => orchestratorNames[id]).join(", ") || "none";
    const list = tasks ?? plan.returning?.tasks;
    const label = (source: TaskSource) =>
      sourceLink({ tasks: source, repository: homeFor(folder, code) }).label;
    const back = links.filter((l) => !l.gone);
    const title = repository ?? folder.name;
    const isNew = tasks && place === "new";
    return madeDraft("/api/projects", {
      request: plan.request,
      title: `Adds ${title} to Ducky.`,
      lines: [
        "Folder: " + pathOf(folder.id),
        ...(folder.moved
          ? [`${movedWords[folder.moved]} Ducky uses the main checkout.`]
          : []),
        "Agents: " + toolNames(own),
        "Tasks: " +
          (list
            ? label(list)
            : back.length && !folder.added
              ? back.map((l) => label(l.tasks)).join(", ") + ", as before"
              : "none yet"),
        "Code: " + (code ? repository : "none"),
        ...(isNew ? ["Workspace: a new worktree, " + quoted(plan.name)] : []),
        "It starts no agent and changes no file of the project.",
      ],
      warnings: [
        ...(adding.length
          ? [`Ducky adds the folder to ${toolNames(adding)}.`]
          : []),
        ...(isNew
          ? [
              newWorkspace({
                ...{ code, mainFree: plan.mainFree },
                tool: orchestratorNames[builder],
              }),
            ]
          : []),
      ],
      seen: lookFor({
        sourceId: folder.id,
        list: list && textOfList({ tasks: list }),
      }),
      target: "project " + folder.id,
      done: `Added ${title}.`,
    });
  },
  happened: lookAt(added, ({ projects }, { list, sourceId }) =>
    projects.enabled().has(sourceId) &&
    (list === undefined ||
      projects
        .list()
        .some(
          (p) =>
            p.sourceId === sourceId &&
            sameSource(p.tasks, listFrom(list, sourceId)),
        ))
      ? "done"
      : undefined,
  ),
  result(_, answer): Record<string, string> {
    const project = answer && projectIn(answer);
    return project ? { project } : {};
  },
});

const leaving = z.object({ sourceId: resourceId, state: text });

// What the route takes away, one after the other.
function placed(
  { projects, stars, team }: Pick<Context, "projects" | "stars" | "team">,
  sourceId: string,
) {
  const ids = projects
    .all()
    .filter((p) => p.sourceId === sourceId)
    .map((p) => p.id);
  return JSON.stringify([
    projects.enabled().has(sourceId),
    stars.list().filter((id) => ids.includes(id)),
    team.follows().some((f) => f.sourceId === sourceId),
  ]);
}

// It names the project, because the folder of the terminal finds none once it is gone. The
// same code must still say that it happened.
const remove = defineShared({
  ...{ name: "project-remove", command: "project", needsCode: true },
  ...{ place: "ducky", path: "/api/projects/remove", values: ["project"] },
  input: z.strictObject({ project: text }),
  about: "Removes the folder of a project from Ducky, and not its files.",
  async draft(ducky, _, { project }) {
    const { sourceId } = named(ducky.projects.list(), project, "project");
    const all = ducky.projects.all().filter((p) => p.sourceId === sourceId);
    const places = placesOf(ducky);
    const link = linkOf(places, sourceId);
    const names = all.map((p) => p.name).join(", ");
    return madeDraft("/api/projects/remove", {
      request: { sourceId },
      title: `Removes ${names} from Ducky.`,
      lines: [
        "Folder: " + pathOf(sourceId),
        leavingWords.kept(
          agentServices().map((s) => s.name),
          codeName(),
        ),
        leavingWords.back(link && teamNameOf(places, link.team)),
      ],
      warnings: [leavingWords.work],
      seen: lookFor({ sourceId, state: placed(ducky, sourceId) }),
      ...{ target: "project " + sourceId, done: `Removed ${names}.` },
    });
  },
  // The star and the link go first, so they can be gone while the project is still there.
  happened: lookAt(leaving, (ducky, { sourceId, state }) =>
    !ducky.projects.enabled().has(sourceId)
      ? "done"
      : placed(ducky, sourceId) === state
        ? "nothing"
        : undefined,
  ),
});

const copied = z.object({ sourceId: resourceId, computer: text });

const isThere = (
  { projects }: Pick<Context, "projects">,
  { computer, sourceId }: z.infer<typeof copied>,
) => projects.checkoutsOf(sourceId).some((c) => c.computer === computer);

const clone = define({
  ...{ name: "project-clone", command: "project", needsCode: true },
  ...{ path: "/api/computers/clone", values: ["computer", "folder?"] },
  about:
    "Brings this project to another computer. Ducky makes a clone there, or uses the folder of a clone. Put a folder with ~ between quotes.",
  input: z.strictObject({
    computer: text,
    folder: text.min(1).max(4096).optional(),
  }),
  async draft(ducky, project, { computer: wanted, folder }) {
    const { name, repository, sourceId } = project;
    const saved = ducky.services.computers?.saved() ?? [];
    const { id, on } = named(saved, wanted, "computer");
    const where = computerName(ducky, id);
    if (!on)
      throw wrong(`Turn on ${where} first, with ducky computer on ${where}.`);
    if (isThere(ducky, { computer: id, sourceId }))
      throw wrong(`This project is already on ${where}.`);
    if (folder && !/^[/~]/.test(folder))
      throw wrong("Give the whole path of the folder there, or one with ~.");
    if (!folder && !hasCode(project))
      throw wrong(
        "Ducky cannot clone this project, because it has no service for its code. Give its folder there.",
      );
    return madeDraft("/api/computers/clone", {
      request: { projectId: project.id, computer: id, folder },
      title: `Brings ${name} to ${where}.`,
      lines: [
        folder
          ? `It uses the clone at ${folder}.`
          : `It clones ${repository} into ~/ducky/${shortName(repository)} there.`,
        "Its work continues where it is. ducky set project.computer chooses the computer of its next work.",
      ],
      seen: lookFor({ sourceId, computer: id }),
      target: `clone ${sourceId} ${id}`,
      done: `${name} is now also on ${where}.`,
    });
  },
  // A clone can be there without its row.
  happened: lookAt(copied, (ducky, of) =>
    isThere(ducky, of) ? "done" : undefined,
  ),
});

export const projectActions: Action[] = [add, remove, clone];
