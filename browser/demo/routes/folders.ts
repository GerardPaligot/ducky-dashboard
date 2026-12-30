import { unreadCommenter } from "../../../shared/launch.ts";
import {
  type FolderCheck,
  type FolderList,
} from "../../../shared/schema/folders.ts";
import { orchestratorId } from "../../../shared/schema/tools.ts";
import { hasAgents } from "../../../shared/services.ts";
import { hasCode } from "../../../shared/tasks.ts";
import { computerOf, placeOn } from "../../../shared/places.ts";
import { computers, foldersThere, homeThere } from "../data/computers.ts";
import { folders as here, home as homeHere, work } from "../data/folders.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { read } from "../state.ts";
import { commenterOf } from "./comments.ts";
import { checkouts, noOrigin, withOutage } from "./projects.ts";

const samples = [...here, ...foldersThere];

const homeOf = (place: string) => {
  const computer = computerOf(place);
  return computer ? placeOn(computer, homeThere) : homeHere;
};

// The folder that the page asks for. A typed path does not say its computer.
function askedIn({ query }: Call, usual = "~") {
  const path = query.get("path") ?? usual;
  const computer = query.get("computer") ?? computerOf(path);
  const known = computers.find((c) => c.id === computer);
  if (known && known.state !== "ready")
    throw new Refusal(502, `${known.name} does not answer.`);
  if (computerOf(path)) return path;
  const whole = path.replace(/^~/, computer ? homeThere : homeHere);
  return placeOn(computer, whole.replace(/\/+$/, ""));
}

const parentOf = (id: string) => id.slice(0, id.lastIndexOf("/"));

const added = (id: string) => read().sources!.some((s) => s.id === id);

// The sample folder, unless macOS keeps it from Ducky.
function find(id: string) {
  const folder = samples.find((f) => f.id === id);
  if (folder?.closed)
    throw new Refusal(
      502,
      "Your Mac does not let Ducky read this folder. Allow it on your Mac, in System Settings, Privacy & Security, Files and Folders. Then try again.",
    );
  return folder;
}

function list(path: string): FolderList {
  const folder = find(path);
  if (!folder)
    throw new Refusal(
      403,
      "Ducky cannot show this folder. Choose a visible one in your home folder.",
    );
  const { id } = folder;
  const home = homeOf(id);
  return {
    id,
    name: id.replace(home, "~"),
    parent: id === home ? undefined : parentOf(id),
    folders: samples
      .filter((f) => f.id !== home && parentOf(f.id) === id)
      .map((f) => ({
        id: f.id,
        name: f.id.slice(id.length + 1),
        git: !!f.git,
        added: added(f.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// The main checkout of a folder, as the server finds it.
function examine(path: string) {
  const chosen = find(path);
  if (!chosen)
    throw new Refusal(
      400,
      "This folder does not exist in the demo. Choose one of the list.",
    );
  const { main } = chosen;
  const root = main ?? chosen.id;
  const checkout = samples.find(
    (f) => f.git && !f.main && (root + "/").startsWith(f.id + "/"),
  );
  if (!checkout)
    throw new Refusal(
      400,
      "This folder is not in a Git repository. Choose the folder of a clone.",
    );
  const { id, repository } = checkout;
  const moved = main ? "worktree" : root === id ? undefined : "inside";
  return { id, repository, moved, unchecked: checkout.unchecked } as const;
}

function check(path: string): FolderCheck {
  const { id, repository, moved } = examine(path);
  const { errors, projects, sources } = withOutage({
    ...read(),
    sources: checkouts(),
  });
  const source = sources!.find((s) => s.id === id);
  return {
    id,
    name: source?.name ?? id.slice(parentOf(id).length + 1),
    ...{ repository, moved },
    added: added(id),
    tools: orchestratorId.options.map((tool) => ({
      id: tool,
      known: !!source?.orchestrators.includes(tool),
      problem: errors[tool],
    })),
    workspaces: source?.workspaces ?? [],
    links: projects!
      .filter((p) => p.sourceId === id)
      .map((p) => ({
        ...{ name: p.name, tasks: p.tasks },
        ...(!hasCode(p) && { code: "none" as const }),
        ...(!hasAgents(p) && { agents: "none" as const }),
        ...{ workspaceId: p.workspaceId, workspaceName: p.workspaceName },
        gone: false,
      })),
  };
}

export const folders: Route[] = [
  {
    method: "GET",
    path: "/api/folder",
    answer: (call) => check(askedIn(call)),
  },
  {
    method: "GET",
    path: "/api/folder/commenter",
    answer(call) {
      const { repository, unchecked } = examine(askedIn(call));
      if (unchecked) throw new Refusal(502, unreadCommenter());
      if (!repository) throw new Refusal(409, noOrigin);
      return commenterOf(repository);
    },
  },
  {
    method: "GET",
    path: "/api/folders",
    answer: (call) =>
      list(askedIn(call, call.query.has("computer") ? "~" : work)),
  },
];
