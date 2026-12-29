import { codeName, toolOf } from "../services/index.ts";
import { realpath } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { type FolderCheck, type FolderTool } from "../shared/schema/folders.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { hasAgents } from "../shared/services.ts";
import { hasCode } from "../shared/tasks.ts";
import { readFolder, showable } from "./browse.ts";
import { expandHome } from "./config.ts";
import { type Git } from "./git.ts";
import { toolNames, unreadOrigin } from "./messages.ts";
import {
  readOrigin,
  repositoryIn,
  real,
  sourceRef,
  type Catalog,
  type Orchestrator,
  type Source,
} from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { type Projects } from "./services.ts";

// Who chooses a folder. A paired device can choose only one that the page shows, or a
// project that is in Ducky.
export interface Chooser {
  home: string;
  device: boolean;
  added: Set<string>;
}

async function findFolder(home: string, path: string) {
  const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";
  const root = await realpath(path).catch((error) => {
    if (!["ENOENT", "ENOTDIR"].includes(code(error)))
      throw new Refusal(
        502,
        "Ducky cannot open this folder. Check its permissions on this Mac.",
      );
    throw new Refusal(
      400,
      "This folder does not exist on this Mac. Check the path.",
    );
  });
  // Git would not say that macOS refused.
  await readFolder(home, root).catch((error) => {
    throw code(error) === "ENOTDIR"
      ? new Refusal(400, "This is a file. Enter the path of its folder.")
      : error;
  });
  return root;
}

// The main checkout of the repository that has this folder, and where the folder was
// when it is another one.
async function findMain(
  git: Git,
  root: string,
): Promise<{ root: string; moved?: FolderCheck["moved"] }> {
  const { top, folder, shared } = await git.checkoutOf(root).catch((error) => {
    const said = String(error.stderr);
    if (/not a git repository/.test(said))
      throw new Refusal(
        400,
        "This folder is not a Git repository. Choose the folder of a clone.",
      );
    if (/must be run in a work tree/.test(said))
      throw new Refusal(
        400,
        "This repository has no files. Choose a normal clone of it.",
      );
    throw new Refusal(502, "Git could not read this folder. Try again.");
  });
  if (folder === shared) {
    const main = await real(top);
    return { root: main, moved: main === root ? undefined : "inside" };
  }
  const main = [...(await git.worktrees(root))].find(([, w]) => w.main)?.[0];
  if (!main)
    throw new Refusal(
      400,
      "This is a worktree without a main checkout. Choose a normal clone.",
    );
  return { ...(await findMain(git, await real(main))), moved: "worktree" };
}

// The main checkout that a path leads to, or a refusal that says what to do. Changes
// nothing.
export async function examine(
  git: Git,
  catalog: Catalog,
  path: string,
  { home, device, added }: Chooser,
) {
  const given = expandHome(path.trim(), home);
  // The same answer for every other folder, so a device cannot learn what exists.
  const checkReach = async (path: string) => {
    if (device && !added.has(path) && !(await showable(home, path)))
      throw new Refusal(
        403,
        "From this device, you can choose only a visible folder in your home folder. Add another folder on your Mac.",
      );
  };
  const find = (root: string) =>
    catalog.sources.find((s) => s.project.id === root);
  const known = await real(given);
  await checkReach(known);
  if (!isAbsolute(given))
    throw new Refusal(
      400,
      find(known) || added.has(known)
        ? "This project is on another host. Choose a project of this Mac."
        : "Enter the whole path of the folder, such as ~/projects/app.",
    );
  if (find(known)?.unread) throw new Refusal(502, unreadOrigin + " Try again.");
  const { root, moved } = await findMain(git, await findFolder(home, given));
  await checkReach(root);
  const repository = repositoryIn(
    await readOrigin(git, root).catch(() => {
      throw new Refusal(502, unreadOrigin + " Try again.");
    }),
  );
  return { root, moved, repository, source: find(root) };
}

// Why a project of this folder cannot have a code service.
export const noOrigin = () =>
  `This repository has no ${codeName()} origin. Set the remote origin to its ${codeName()} address, or choose None for Code.`;

export type Folder = Awaited<ReturnType<typeof examine>>;

// Such a tool cannot tell which project has a workspace when two have the same name.
function sameName(
  id: OrchestratorId,
  tool: Orchestrator | undefined,
  { root, source }: Folder,
  { sources }: Catalog,
) {
  const name = source?.handles[id]?.name ?? basename(root);
  return tool &&
    toolOf(id).uniqueNames &&
    sources.some((s) => s.project.id !== root && s.handles[id]?.name === name)
    ? `${orchestratorNames[id]} already has another project with the name ${name}. Rename that one there first.`
    : undefined;
}

function problemOf(
  id: OrchestratorId,
  tool: Orchestrator | undefined,
  { absent, errors, reasons }: Catalog,
) {
  const name = orchestratorNames[id];
  if (!tool)
    return `Ducky does not use ${name}. Add it to DUCKY_ORCHESTRATORS and restart Ducky.`;
  if (errors.includes(id)) return reasons[id];
  if (absent.includes(id)) return `${name} is not installed.`;
  if (!tool.addProject)
    return `${name} runs on another host, so it cannot have a folder of this Mac.`;
}

export const toolsFor = (
  catalog: Catalog,
  orchestrators: Orchestrator[],
  folder: Folder,
): FolderTool[] =>
  orchestratorId.options.map((id) => {
    const tool = orchestrators.find((o) => o.id === id);
    const known = !!folder.source?.handles[id];
    const problem =
      (known ? undefined : problemOf(id, tool, catalog)) ??
      sameName(id, tool, folder, catalog);
    return { id, known, problem };
  });

export const workspacesOf = (catalog: Catalog, root: string) =>
  [...catalog.workspaces]
    .filter(([, w]) => w.root === root)
    .map(([id, { name }]) => ({ id, name }));

// Whether a link leads nowhere now. A tool that did not answer may hide its workspace.
export const isGone = (
  link: DuckyProject,
  repository: string | undefined,
  workspaces: { id: string }[],
) =>
  (hasCode(link) && link.repository !== repository) ||
  (hasAgents(link) && !workspaces.some((w) => w.id === link.workspaceId));

export async function checkFolder(
  git: Git,
  catalog: Catalog,
  orchestrators: Orchestrator[],
  projects: Projects,
  path: string,
  chooser: Chooser,
): Promise<FolderCheck> {
  const folder = await examine(git, catalog, path, chooser);
  const { root, moved, repository, source } = folder;
  const workspaces = workspacesOf(catalog, root);
  return {
    id: root,
    name: source?.project.name ?? basename(root),
    repository,
    moved,
    added: chooser.added.has(root),
    tools: toolsFor(catalog, orchestrators, folder),
    workspaces,
    links: projects
      .all()
      .filter((p) => p.sourceId === root)
      .map((p) => ({
        name: p.name,
        tasks: p.tasks,
        ...(!hasCode(p) && { code: "none" as const }),
        ...(!hasAgents(p) && { agents: "none" as const }),
        workspaceId: p.workspaceId,
        workspaceName: p.workspaceName,
        gone: !catalog.errors.length && isGone(p, repository, workspaces),
        app: p.services.crashes?.app,
      })),
  };
}

// Adds the folder to the tools that lack it, and returns what they list after that.
// Only the lists decide, because a tool can add a folder and still fail to answer.
export async function register(
  directory: () => Promise<Catalog>,
  orchestrators: Orchestrator[],
  root: string,
  missing: OrchestratorId[],
) {
  await Promise.all(
    orchestrators
      .filter((o) => missing.includes(o.id))
      .map((o) => o.addProject?.(root).catch(() => {})),
  );
  const catalog = await directory();
  const source = catalog.sources.find((s) => s.project.id === root);
  const failed = missing.filter((id) => !source?.handles[id]);
  if (!source || failed.length) {
    const silent = failed.filter((id) => catalog.errors.includes(id));
    const refused = failed.filter((id) => !silent.includes(id));
    const done = orchestratorId.options.filter((id) => source?.handles[id]);
    throw new Refusal(
      502,
      [
        ...(refused.length
          ? [`${toolNames(refused)} did not add this folder.`]
          : []),
        ...(silent.length
          ? [
              `${toolNames(silent)} did not confirm, and Ducky could not read the list to check.`,
            ]
          : []),
        ...(done.length ? [`${toolNames(done)} has it.`] : []),
        `Nothing is linked yet. Check ${toolNames(failed)}, then try again. Ducky asks only for what is missing.`,
      ].join(" "),
    );
  }
  return { catalog, source };
}

// Opens the main checkout in a tool that has the project and does not list it.
export async function openMain(
  orchestrators: Orchestrator[],
  source: Source,
  directory: () => Promise<Catalog>,
) {
  const root = source.project.id;
  for (const tool of orchestrators) {
    const ref = sourceRef(source, tool.id);
    if (!ref || !tool.openCheckout) continue;
    const opened = await tool.openCheckout(ref).catch(() => undefined);
    // It can open the workspace and still fail to answer.
    if (opened) return opened;
    const later = await directory();
    if (later.workspaces.get(root)?.handles[tool.id])
      return workspacesOf(later, root).find((w) => w.id === root)!;
  }
  throw new Refusal(
    502,
    `${toolNames(source.project.orchestrators)} has the project, but does not list its main checkout yet. Nothing is saved. Try again.`,
  );
}
