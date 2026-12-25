import { readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import {
  type FolderCheck,
  type FolderList,
  type FolderTool,
} from "../shared/schema/folders.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { expandHome } from "./config.ts";
import { toolNames, uncheckedTools, unreadOrigin } from "./messages.ts";
import {
  execute,
  options,
  readOrigin,
  real,
  worktrees,
  type Catalog,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { type Projects } from "./services.ts";

export const onlyKnown =
  "From this device, you can choose only a project that Paseo or Orca already knows. Add another folder on your Mac.";

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

async function findFolder(path: string) {
  try {
    const root = await realpath(path);
    if ((await stat(root)).isDirectory()) return root;
  } catch (error) {
    if (!["ENOENT", "ENOTDIR"].includes(codeOf(error) ?? ""))
      throw new Refusal(
        502,
        "Ducky cannot open this folder. Check its permissions on this Mac.",
      );
    throw new Refusal(
      400,
      "This folder does not exist on this Mac. Check the path.",
    );
  }
  throw new Refusal(400, "This is a file. Enter the path of its folder.");
}

// Rejects unless the folder is the main checkout of a repository.
async function checkMain(root: string) {
  const { stdout } = await execute(
    "git",
    [
      ...["rev-parse", "--path-format=absolute"],
      ...["--show-toplevel", "--git-dir", "--git-common-dir"],
    ],
    // The refusals below read the message, so it must be in English.
    { ...options, cwd: root, env: { ...process.env, LC_ALL: "C" } },
  ).catch((error) => {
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
  const [top, folder, shared] = stdout.trim().split("\n");
  if ((await real(top)) !== root)
    throw new Refusal(
      400,
      `This folder is inside a repository. Choose ${top} instead.`,
    );
  if (folder === shared) return;
  const main = [...(await worktrees(root))].find(([, w]) => w.main)?.[0];
  throw new Refusal(
    400,
    main
      ? `This is a worktree. Choose its main checkout instead: ${main}.`
      : "This is a worktree without a main checkout. Choose a normal clone.",
  );
}

// The folder that a path names, or a refusal that says what to do. Changes nothing.
export async function examine(
  catalog: Catalog,
  path: string,
  // A paired device cannot look at the other folders of this Mac.
  knownOnly: boolean,
) {
  const given = expandHome(path.trim());
  const known = await real(given);
  const source = catalog.sources.find((s) => s.project.id === known);
  if (!source && knownOnly)
    throw catalog.errors.length
      ? new Refusal(502, uncheckedTools(catalog))
      : new Refusal(403, onlyKnown);
  if (!isAbsolute(given))
    throw new Refusal(
      400,
      source
        ? "This project is on another host. Choose a project of this Mac."
        : "Enter the whole path of the folder, such as ~/projects/app.",
    );
  if (source?.unread) throw new Refusal(502, unreadOrigin + " Try again.");
  const root = await findFolder(given);
  await checkMain(root);
  const { repository } = await readOrigin(root).catch(() => {
    throw new Refusal(502, unreadOrigin + " Try again.");
  });
  if (!repository)
    throw new Refusal(
      400,
      "This repository has no GitHub origin. Set the remote origin to its GitHub address, then try again.",
    );
  return { root, repository, source };
}

export type Folder = Awaited<ReturnType<typeof examine>>;

// Paseo cannot tell which project has a workspace when two have the same name.
function sameName(
  id: OrchestratorId,
  tool: Orchestrator | undefined,
  { root, source }: Folder,
  { sources }: Catalog,
) {
  const name = source?.handles[id]?.name ?? basename(root);
  return tool?.uniqueNames &&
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
  repository: string,
  workspaces: { id: string }[],
) =>
  link.repository !== repository ||
  !workspaces.some((w) => w.id === link.workspaceId);

export async function checkFolder(
  catalog: Catalog,
  orchestrators: Orchestrator[],
  projects: Projects,
  path: string,
  knownOnly: boolean,
): Promise<FolderCheck> {
  const folder = await examine(catalog, path, knownOnly);
  const { root, repository, source } = folder;
  const workspaces = workspacesOf(catalog, root);
  return {
    id: root,
    name: source?.project.name ?? basename(root),
    repository,
    enabled: projects.enabled().has(root),
    tools: toolsFor(catalog, orchestrators, folder),
    workspaces,
    links: projects
      .all()
      .filter((p) => p.sourceId === root)
      .map((p) => ({
        name: p.name,
        tasks: p.tasks,
        workspaceId: p.workspaceId,
        workspaceName: p.workspaceName,
        gone: !catalog.errors.length && isGone(p, repository, workspaces),
      })),
  };
}

// Main checkouts beside the known projects. A worktree has a file named .git.
export async function foldersBeside(catalog: Catalog): Promise<FolderList> {
  const known = new Set(catalog.sources.map((s) => s.project.id));
  const parents = new Set([...known].filter(isAbsolute).map(dirname));
  if (!known.size && catalog.errors.length)
    throw new Refusal(502, uncheckedTools(catalog));
  let unread = false;
  const found = await Promise.all(
    [...parents].map(async (parent) => {
      const names = await readdir(parent).catch(() => {
        unread = true;
        return [];
      });
      return Promise.all(
        names.map(async (name) => {
          const path = join(parent, name);
          const git = await stat(join(path, ".git")).catch(() => undefined);
          return git?.isDirectory() ? [await real(path)] : [];
        }),
      );
    }),
  );
  const folders = [...new Set(found.flat(2))]
    .filter((path) => !known.has(path))
    .map((path) => ({ id: path, name: basename(path) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!folders.length && unread)
    throw new Refusal(502, "Ducky could not list the folders of this Mac.");
  return { folders };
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
