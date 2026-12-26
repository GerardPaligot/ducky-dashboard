import { existsSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { launchBranch, worktreeReasons } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Publication } from "../shared/schema/publish.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import {
  worktreeList,
  type Worktree,
  type WorktreeKeeping,
  type WorktreeList,
  type WorktreeRemoval,
  type WorktreeResult,
} from "../shared/schema/worktrees.ts";
import { expandHome, repository as followed } from "./config.ts";
import { type Context } from "./context.ts";
import { decisionOn, undecided } from "./decisions.ts";
import { toolNames, uncheckedTools } from "./messages.ts";
import {
  defaultBranch,
  execute,
  options,
  real,
  removeTimeout,
  worktrees,
  type Catalog,
  type Source,
} from "./orchestrators/index.ts";
import {
  readOwners,
  type Linked,
  type Owners,
  type Standing,
} from "./owners.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Projects } from "./services.ts";
import { readSpec } from "./specs.ts";
import { inBatches } from "./sources/cache.ts";
import { type Published, type Push } from "./sources/github.ts";
import { explain, isRefused } from "./sources/problems.ts";
import { alone, busy } from "./worktrees.ts";

// What a cleanup needs from the context.
type Ducky = Pick<
  Context,
  | "designs"
  | "directory"
  | "kept"
  | "linkedAgents"
  | "progress"
  | "projects"
  | "services"
>;

// `silent` has the projects for which an agent tool or GitHub did not answer, so the
// list can lack what an earlier one had.
export interface Listing {
  list: WorktreeList;
  silent: string[];
}

// How a removal ended.
export type Removed = Pick<WorktreeResult, "reason"> & {
  state: "removed" | "stayed" | "unconfirmed";
};

const week = 7 * 86_400_000;

// Not trimmed, because a file name can start or end with a space.
const run = (cwd: string, ...args: string[]) =>
  execute(
    "git",
    ["--no-optional-locks", "-c", "log.showSignature=false", ...args],
    { ...options, cwd, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
  );
const read = async (cwd: string, ...args: string[]) =>
  (await run(cwd, ...args)).stdout;

// Git only warns about a folder that it cannot open.
async function readStatus(cwd: string) {
  const { stdout, stderr } = await run(
    cwd,
    "status",
    "--porcelain",
    "-z",
    "--no-renames",
    "--untracked-files=all",
    "--ignore-submodules=none",
  );
  return { files: stdout.split("\0").filter(Boolean), partial: !!stderr };
}

const restoreIt = " Run git worktree repair or restore its folder first.";

const unreadable = ({ missing }: Facts) =>
  "Git could not read it." +
  (missing ? restoreIt : " Run git status there to see why.");

const lines = (text: string) => text.split("\n").filter(Boolean);

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(folder + sep);

// Any other error means that Ducky cannot tell, so it throws.
export const isGone = (path: string) =>
  lstat(path).then(
    () => false,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return true;
      throw error;
    },
  );

interface Row {
  // As Git names it. `id` is the real path.
  path: string;
  id: string;
  branch: string;
  head: string;
  main: boolean;
  locked: boolean;
}

interface Repository {
  source: Source;
  // Every project that uses it.
  sourceIds: string[];
  // Where Git commands run when the worktree itself may be gone.
  root: string;
  rows: Row[];
}

interface Facts extends Row {
  missing: boolean;
  // Why Ducky cannot tell whether work would be lost.
  problem?: string;
  // Why Ducky never removes it, even when nothing would be lost.
  keep?: string;
  running: boolean;
  // Why a design there still needs the owner. Only this folder has its file.
  design?: string;
  agents: Catalog["agents"];
  activeAt?: number;
  committedAt?: number;
  files?: number;
  commits?: number;
  submodules: boolean;
  // Commits that only its private Git folder has: on no branch, or in a submodule.
  hidden: number;
  // The branches that contain its commit in the last fetch, and its own names.
  pushes: Push[];
  names: string[];
  pr?: Worktree["pr"];
  manager?: { id: OrchestratorId; path: string };
  // Absent for the main checkout, and before a removal that they would not change.
  owners?: Owners;
  // Absent when it would not change the group.
  standing?: Standing;
}

type Checked = Worktree &
  Pick<Facts, "path" | "missing" | "owners" | "standing"> & {
    root: string;
    tool?: Facts["manager"];
  };

interface Check {
  ducky: Ducky;
  catalog: Catalog;
  agents: Linked;
  // Before a removal.
  fresh: boolean;
  assignments: Assignment[];
  publications: Publication[];
  linked: Set<string>;
  designAt: DesignAt;
  // Every worktree and workspace that exists, to find one inside another.
  folders: string[];
  // Projects whose worktrees Git could not list. One can be inside another.
  unlisted: string[];
}

async function listRows(cwd: string): Promise<Row[]> {
  return Promise.all(
    [...(await worktrees(cwd))].map(async ([path, row]) => ({
      ...row,
      path,
      id: await real(path),
    })),
  );
}

// Two projects can share a repository. Its main checkout names it.
async function findRepositories(catalog: Catalog, projects: Projects) {
  const errors: (WorktreeList["errors"][number] & { sourceId: string })[] = [];
  const found = new Map<string, Repository>();
  const folders = [...catalog.workspaces.keys()];
  const unlisted: string[] = [];
  await Promise.all(
    catalog.sources.map(async (source) => {
      if (!source.git) return;
      const { enabled } = source;
      const { id, name } = source.project;
      if (!isAbsolute(id)) {
        if (enabled)
          errors.push({
            sourceId: id,
            project: name,
            reason: "It is on another computer. Ducky only checks this Mac.",
          });
        return;
      }
      try {
        const rows = await listRows(id);
        for (const row of rows)
          // One that Ducky cannot look at may exist.
          if (!(await isGone(row.id).catch(() => false))) folders.push(row.id);
        if (!enabled || !rows.length) return;
        const [first] = rows;
        const known = found.get(first.id);
        const sourceIds = [...(known?.sourceIds ?? []), id];
        found.set(
          first.id,
          known && id !== first.id
            ? { ...known, sourceIds }
            : { source, sourceIds, root: first.main ? first.id : id, rows },
        );
      } catch {
        if (!(await isGone(id).catch(() => false))) unlisted.push(name);
        if (enabled)
          errors.push({
            sourceId: id,
            project: name,
            reason: "Git could not list its worktrees. Check its folder.",
          });
      }
    }),
  );
  // A tool that is down hides the projects that only it knows.
  if (catalog.errors.length)
    for (const id of projects.enabled())
      if (!catalog.sources.some((s) => s.project.id === id))
        errors.push({
          sourceId: id,
          project: basename(id),
          reason: uncheckedTools(catalog),
        });
  return { repositories: [...found.values()], errors, folders, unlisted };
}

// The folder that Git deletes with a worktree. It exists even when the worktree is gone.
async function privateFolder(shared: Promise<string>, { main, path }: Row) {
  const common = await shared;
  if (main) return real(common);
  const parent = join(common, "worktrees");
  for (const name of await readdir(parent)) {
    const dir = join(parent, name);
    const link = await readFile(join(dir, "gitdir"), "utf8").catch(() => "");
    if (link && resolve(dir, link.replace(/\n$/, "")) === join(path, ".git"))
      return real(dir);
  }
  throw Error();
}

// A submodule name can contain slashes, and a submodule can have its own.
async function findModules(folder: string): Promise<string[]> {
  if (await isGone(folder)) return [];
  const entries = await readdir(folder, { withFileTypes: true });
  const names = entries.map((e) => e.name);
  if (names.includes("HEAD") && names.includes("objects"))
    return [folder, ...(await findModules(join(folder, "modules")))];
  const inner = entries.filter((e) => e.isDirectory());
  return (
    await Promise.all(inner.map((e) => findModules(join(folder, e.name))))
  ).flat();
}

// The commits that only this submodule has. A tag that was fetched is proof, but it
// looks like a local one. So a commit made here needs a branch of the remote.
async function countUnpushed(module: string) {
  // Its settings can name a folder that is gone.
  const git = ["--git-dir=" + module, "--work-tree=."];
  const history = lines(
    await read(module, ...git, "log", "-g", "--format=%H %gs", "HEAD"),
  );
  const list = async (rows: string[], ...known: string[]) =>
    lines(
      await read(
        module,
        ...[...git, "rev-list", ...new Set(rows.map((r) => r.split(" ")[0]))],
        ...["--glob=refs/worktree", ...known, "--remotes"],
      ),
    );
  const made = history.filter(
    (row) => !/^\w+ (checkout|clone|reset):/.test(row),
  );
  return new Set([
    ...(await list(history, "--all", "--not", "--tags")),
    ...(await list(made, "--not")),
  ]).size;
}

// Work that no file shows, and that Git deletes with the worktree.
async function readPrivate(root: string, dir: string, facts: Facts) {
  const names = ["rebase-merge", "rebase-apply", "MERGE_HEAD"];
  if ([...names, "MERGE_AUTOSTASH"].some((n) => existsSync(join(dir, n))))
    facts.problem ??=
      "A rebase or a merge is not finished there. Finish or abort it.";
  const modules = await findModules(join(dir, "modules"));
  facts.submodules = modules.length > 0;
  for (const module of modules) facts.hidden += await countUnpushed(module);
  // The main checkout always stays.
  if (facts.main) return;
  const git = "--git-dir=" + dir;
  const seen = new Set(
    lines(await read(root, git, "log", "-g", "--format=%H", "HEAD")),
  );
  const lost = async (...known: string[]) =>
    lines(
      await read(
        root,
        ...[git, "rev-list", ...seen, "--glob=refs/worktree", "--not"],
        ...["--branches", "--tags", "--remotes", facts.head, ...known],
      ),
    );
  let commits = await lost();
  if (commits.length) {
    // The branches stay, and their own history with them.
    const stay = new Set(
      lines(await read(root, "log", "-g", "--format=%H", "--branches")),
    );
    commits = await lost(...commits.filter((commit) => stay.has(commit)));
  }
  facts.hidden += commits.length;
}

// What the folder itself can tell. Facts that were read stay when a later one fails.
async function readFolder(root: string, common: Promise<string>, facts: Facts) {
  const { id } = facts;
  if (await isGone(join(id, ".git"))) {
    facts.problem ??=
      "Its .git file is gone, so Git cannot check it. Look at what is left in the folder, then delete the folder.";
    return;
  }
  const [top, dir, head] = lines(
    await read(
      id,
      "rev-parse",
      "--path-format=absolute",
      "--show-toplevel",
      "--git-dir",
      "HEAD",
    ),
  );
  // With a broken .git, Git could answer for the repository around it.
  if ((await real(top)) !== id || head !== facts.head) throw Error();
  const own = await privateFolder(common, facts);
  if ((await real(dir)) !== own) {
    facts.problem ??=
      "Another repository is in its folder. Look at it, then move it elsewhere.";
    return;
  }
  const last =
    (await read(id, "log", "-g", "-1", "--date=unix", "--format=%gd")).match(
      /@\{(\d+)\}/,
    )?.[1] ?? (await read(id, "log", "-1", "--format=%ct", head));
  const times = [Number(last) * 1000];
  const { files, partial } = await readStatus(id);
  if (partial)
    facts.problem ??=
      "Git could not read everything there. Run git status there to see why.";
  facts.files = files.length;
  await inBatches(files.slice(0, 1000), async (file) => {
    // A deleted file has no date.
    const stat = await lstat(join(id, file.slice(3))).catch(() => undefined);
    if (stat) times.push(stat.mtimeMs);
  });
  facts.activeAt = Math.max(...times);
  const index = (await read(id, "ls-files", "-s", "-v", "-z"))
    .split("\0")
    .flatMap((row) => {
      const [, tag, mode, name] = row.match(/^(\S) (\d+) [^\t]*\t(.*)$/s) ?? [];
      return name ? [{ tag, mode, path: join(id, name) }] : [];
    });
  await inBatches(
    index.filter((file) => /[a-zS]/.test(file.tag) || file.mode === "160000"),
    async ({ tag, mode, path }) => {
      // Git leaves out changes in files with these marks. In a sparse checkout, the
      // marked files do not exist.
      if (/[a-zS]/.test(tag) && !(await isGone(path)))
        facts.problem ??=
          "Git ignores changes in some files there, marked skip-worktree or assume-unchanged. Check them first.";
      if (mode !== "160000") return;
      const stat = await lstat(join(path, ".git")).catch(() => undefined);
      if (stat?.isDirectory())
        facts.problem ??=
          "Another repository is inside it, and Ducky cannot check its commits. Look at that repository in a terminal first.";
    },
  );
  await readPrivate(root, own, facts);
}

// What stays in Git when the folder is gone.
async function readMissing(
  root: string,
  common: Promise<string>,
  facts: Facts,
) {
  facts.activeAt =
    Number(await read(root, "log", "-1", "--format=%ct", facts.head)) * 1000;
  const dir = await privateFolder(common, facts);
  // Reasons about the tools do not count, because Git removes this entry itself.
  facts.problem = undefined;
  await readPrivate(root, dir, facts);
  const git = "--git-dir=" + dir;
  if (await read(root, git, "diff-index", "--cached", "--name-only", "HEAD"))
    facts.problem ??= "It has staged changes that are in no commit.";
  if (facts.problem) facts.problem += restoreIt;
}

// How many commits the last fetch did not see. GitHub decides later.
async function readCommits(
  root: string,
  base: string | null,
  upstreams: Promise<Map<string, string>>,
  facts: Facts,
) {
  const { head, branch } = facts;
  const count = async (...known: string[]) =>
    Number(await read(root, "rev-list", "--count", head, "--not", ...known));
  if (branch) {
    const upstream = (await upstreams).get(branch);
    facts.names = [branch];
    // A new branch can follow the default one, whose pull requests are not its own.
    if (upstream && "origin/" + upstream !== base) facts.names.push(upstream);
  }
  const ahead = base ? await count("refs/remotes/" + base) : undefined;
  const remote = "refs/remotes/origin/";
  if (ahead === 0) {
    if (branch || !base?.startsWith("origin/")) return 0;
    // Nothing else holds this commit, so GitHub has to confirm its default branch.
    const tip = (await read(root, "rev-parse", "refs/remotes/" + base)).trim();
    facts.pushes = [{ head, tip, branch: base.slice("origin/".length) }];
    return 1;
  }
  const own = (name: string) => (facts.names.includes(name) ? 0 : 1);
  facts.pushes = lines(
    await read(
      root,
      "for-each-ref",
      "--contains=" + head,
      "--format=%(objectname) %(refname)",
      remote,
    ),
  )
    .map((line) => {
      const [tip, ref] = line.split(" ");
      return { head, tip, branch: ref.slice(remote.length) };
    })
    .filter(({ branch }) => branch !== "HEAD")
    .sort((a, b) => own(a.branch) - own(b.branch))
    .slice(0, 20);
  return Math.max(1, (await count("--remotes=origin")) || (ahead ?? 0));
}

function isPublished({ head }: Facts, github: Published) {
  return (
    github.pushed.has(head) ||
    github.heads
      .get(head)
      ?.some(
        (pr) =>
          pr.state === "OPEN" ||
          (pr.state === "MERGED" && pr.headRefOid === head),
      )
  );
}

function openPR({ head, names }: Facts, github: Published) {
  return (
    names
      .flatMap((name) => github.branches.get(name) ?? [])
      .find((pr) => !pr.isCrossRepository || pr.headRefOid === head) ??
    github.heads.get(head)?.find((pr) => pr.state === "OPEN")
  );
}

const hidden =
  "Some commits are only in its history or in a submodule, on no branch that stays.";

const dateOf = (agent: { updatedAt: string }) =>
  Date.parse(agent.updatedAt) || 0;

// The owner knows a task better than a branch.
function titleOf({ owners, pr, agents, branch, head }: Facts) {
  const [last] = agents
    .filter((agent) => agent.title)
    .sort((a, b) => dateOf(b) - dateOf(a));
  return (
    owners?.taskTitle ||
    pr?.title ||
    owners?.pullTitle ||
    last?.title ||
    branch ||
    "No branch · " + head.slice(0, 7)
  );
}

const designWaits = "Its design waits for you. Approve it or stop it first.";

type DesignAt = (row: Pick<Row, "id" | "branch">) => string | undefined;

// Why the design of a worktree still needs the owner.
async function openPlaces(
  stores: Pick<Ducky, "designs" | "projects">,
): Promise<DesignAt> {
  const { designs, projects } = stores;
  const waiting = undecided(stores);
  const places = new Map<string | undefined, string>();
  await Promise.all(
    designs.all().map(async (design) => {
      const end = decisionOn(design, projects);
      const place = projects.assignment(design.id)?.workspaceId;
      if (end?.kind !== "approved" || !place) return;
      const now = await readSpec(place, design.path);
      if ("version" in now && now.version !== end.version)
        places.set(
          place,
          `${design.path} changed after you approved it. Approve the new version, or delete this file, first.`,
        );
    }),
  );
  for (const { id } of waiting)
    places.set(projects.assignment(id)?.workspaceId, designWaits);
  // The start of a designer that was not confirmed has only its branch.
  const branches = new Set(
    waiting.map(({ build }) => launchBranch(build.requestId)),
  );
  return ({ id, branch }) =>
    places.get(id) ?? (branches.has(branch) ? designWaits : undefined);
}

const noteOf = (standing?: Standing) =>
  standing && "note" in standing ? standing.note : undefined;

function classify(
  facts: Facts,
  now: number,
): Pick<Worktree, "group" | "note" | "reason" | "removable"> {
  const { keep, problem, locked, branch, commits, standing } = facts;
  const { activeAt = 0 } = facts;
  if (facts.missing) {
    const note =
      (keep && keep + " Restore its folder, then refresh the page.") ??
      (locked
        ? "It is locked in Git. Run git worktree unlock first."
        : (problem ??
          (facts.hidden
            ? hidden + restoreIt
            : !branch && commits !== 0
              ? "It has no branch, and its commits may be nowhere else. Create a branch from its commit first."
              : undefined)));
    return { group: "missing", note, removable: !note };
  }
  const stays = (group: Worktree["group"], note?: string) => ({
    group,
    note,
    removable: false,
  });
  if (facts.running) return stays("active", worktreeReasons.occupied);
  if (facts.design) return stays("waiting", facts.design);
  const finished = standing?.kind === "finished";
  if (!finished && now - activeAt < week) return stays("active");
  if (problem) return stays("unknown", problem);
  if (facts.files || commits)
    return stays(
      "risk",
      facts.hidden ? hidden + " Run git reflog there to find them." : undefined,
    );
  if (facts.pr) return stays("waiting");
  if (keep) return stays("kept", keep);
  if (standing?.kind === "unsure") return stays("unknown", standing.note);
  if (standing?.kind === "open") return stays("waiting", standing.note);
  const reason = finished ? standing.reason : "inactive";
  return { group: "safe", reason, removable: true };
}

async function checkRepository(
  context: Check,
  { source, sourceIds, root, rows }: Repository,
): Promise<{ rows: Omit<Checked, "kept">[]; silent: string[] }> {
  const { ducky, catalog, assignments, linked, folders, unlisted } = context;
  const { services } = ducky;
  const { repository } = source.project;
  const down = [...catalog.errors];
  const managers = new Map<string, NonNullable<Facts["manager"]>>();
  const owned = await Promise.all(
    services.orchestrators
      .filter((tool) => !down.includes(tool.id))
      .map(async ({ id, worktrees }) => {
        const paths = await worktrees(root).catch(() => {
          down.push(id);
          return [];
        });
        return { id, paths };
      }),
  );
  // Orca lists every worktree. Paseo lists its own, and has to forget them too.
  for (const tool of orchestratorId.options)
    for (const path of owned.find((o) => o.id === tool)?.paths ?? []) {
      const id = await real(path);
      if (!managers.has(id)) managers.set(id, { id: tool, path });
    }
  const shared = down.length
    ? `Ducky could not check ${toolNames(down)}. Check that ${down.length > 1 ? "they run" : "it runs"}, then refresh the page.`
    : unlisted.length
      ? `Git could not list the worktrees of ${unlisted.join(", ")}, and one can be inside it. Run git worktree list in ${unlisted.length > 1 ? "each project" : "that project"} to see why.`
      : repository
        ? undefined
        : "Its project has no GitHub origin, so Ducky cannot check its commits. Set origin to its GitHub address, then refresh the page.";
  const agents = await Promise.all(
    catalog.agents.map(async (agent) => ({
      agent,
      cwd: await real(expandHome(agent.cwd)),
    })),
  );
  const base = await defaultBranch(root).catch(() => null);
  const own = await real(followed);
  // The Git folder that every worktree shares.
  const common = read(
    root,
    ...["rev-parse", "--path-format=absolute", "--git-common-dir"],
  ).then((path) => path.replace(/\n$/, ""));
  // The branch that each local one follows on GitHub.
  const upstreams = read(
    root,
    ...["for-each-ref", "--format=%(refname) %(upstream:remoteref)"],
    "refs/heads",
  ).then(
    (refs) =>
      new Map(
        lines(refs).map((line) => {
          const [branch, upstream = ""] = line
            .split(" ")
            .map((ref) => ref.replace("refs/heads/", ""));
          return [branch, upstream] as const;
        }),
      ),
  );
  // Each worktree that needs one of them reports its failure.
  for (const shared of [common, upstreams]) shared.catch(() => {});
  const all: Facts[] = [];
  await inBatches(rows, async (row) => {
    const { id } = row;
    const facts: Facts = {
      ...row,
      missing: false,
      problem: row.locked
        ? "It is locked in Git. Run git worktree unlock first."
        : shared,
      keep: row.main
        ? "It is the main checkout."
        : linked.has(id) || catalog.sources.some((s) => s.project.id === id)
          ? "A project in Ducky or in an agent tool uses it."
          : id === own
            ? "Ducky follows this checkout."
            : folders.some((path) => path !== id && inside(path, id))
              ? "Another worktree is inside it."
              : undefined,
      running: busy(catalog, id, assignments, context.publications),
      design: context.designAt(row),
      agents: agents
        .filter(
          ({ agent, cwd }) => agent.workspace.id === id || inside(cwd, id),
        )
        .map(({ agent }) => agent),
      submodules: false,
      hidden: 0,
      pushes: [],
      names: [],
      manager: managers.get(id),
    };
    all.push(facts);
    const disk = id.match(/^\/Volumes\/[^/]+/)?.[0];
    try {
      const gone = await isGone(id);
      if (gone && disk && (await isGone(disk)))
        facts.problem =
          "Its disk is not connected. Connect it, then refresh the page.";
      else facts.missing = gone;
      if (/^0+$/.test(row.head))
        facts.problem ??=
          "It has no commit yet." +
          (facts.missing
            ? restoreIt
            : " Make the first one there, then refresh the page.");
      else if (facts.missing) await readMissing(root, common, facts);
      else if (!gone) await readFolder(root, common, facts);
    } catch {
      facts.problem ??= unreadable(facts);
    }
    if (!/^0+$/.test(row.head)) {
      facts.committedAt = await read(
        root,
        "log",
        "-1",
        "--format=%ct",
        row.head,
      )
        .then((seconds) => Number(seconds) * 1000)
        .catch(() => undefined);
      facts.commits = await readCommits(root, base, upstreams, facts).catch(
        () => {
          facts.problem ??= unreadable(facts);
          return undefined;
        },
      );
    }
    const updates = facts.agents
      .map((a) => Date.parse(a.updatedAt))
      .filter(Number.isFinite);
    if (updates.length)
      facts.activeAt = Math.max(facts.activeAt ?? 0, ...updates);
    if (facts.submodules && !facts.missing && facts.manager?.id !== "paseo")
      facts.keep ??= "It has submodules, so Git does not remove it.";
  });
  const heads = all.filter((f) => f.commits).map((f) => f.head);
  const branches = all.flatMap((f) => f.names);
  let failure: unknown;
  const github = !repository
    ? undefined
    : await services
        .readPublished(repository, {
          heads: [...new Set(heads)],
          branches: [...new Set(branches)],
          pushes: all.flatMap((f) => f.pushes),
        })
        .catch((error: unknown) => {
          failure = error;
        });
  // The others stay, whatever their tasks say.
  const decides = (f: Facts) => !f.missing && !f.running && !f.keep;
  const owners = repository
    ? await readOwners(
        ducky,
        context.agents,
        // The list shows what each one is for. Many tasks go through the main checkout,
        // so none of them names it.
        all
          .filter((f) => decides(f) || (!context.fresh && !f.main))
          .map((f) => ({
            ...{ id: f.id, repository, branch: f.branch },
            names: f.names.filter((name) => "origin/" + name !== base),
            agents: f.agents.map((a) => a.id),
            committedAt: f.committedAt,
          })),
        context.fresh,
      )
    : new Map<string, Owners>();
  const now = Date.now();
  const checked = all.map((facts) => {
    facts.owners = owners.get(facts.id);
    if (decides(facts)) facts.standing = facts.owners?.standing;
    if (!github) {
      // A missing folder with a branch loses nothing, whatever GitHub has.
      if (!facts.missing)
        facts.problem ??=
          explain("GitHub", failure, { what: repository }) +
          " Refresh the page later to check again.";
      // The last fetch is no proof of what GitHub has now.
      if (facts.commits) facts.commits = undefined;
    } else {
      if (isPublished(facts, github)) facts.commits = 0;
      facts.pr = openPR(facts, github);
    }
    if (facts.commits !== undefined) facts.commits += facts.hidden;
    const { activeAt, manager, missing } = facts;
    return {
      ...classify(facts, now),
      id: facts.id,
      title: titleOf(facts),
      path: facts.path,
      root,
      missing,
      project: source.project.name,
      sourceIds,
      main: facts.main,
      branch: facts.branch || undefined,
      head: facts.head,
      activeAt:
        activeAt === undefined ? undefined : new Date(activeAt).toISOString(),
      files: facts.files,
      commits: facts.commits,
      agents: facts.agents,
      pr: facts.pr,
      taskIds: facts.owners && [
        ...new Set([...facts.owners.tasks, ...facts.owners.named]),
      ],
      pulls: facts.owners?.allPulls,
      owners: facts.owners,
      standing: facts.standing,
      // Git forgets an entry without a folder, whoever made it.
      manager: missing ? undefined : manager?.id,
      tool: missing ? undefined : manager,
    };
  });
  const isSilent =
    down.length > 0 ||
    (failure !== undefined && !isRefused("GitHub", failure)) ||
    [...owners.values()].some((o) => o.silent);
  return { rows: checked, silent: isSilent ? sourceIds : [] };
}

// Checks every worktree, or only those of a project, or only the one with this id.
async function check(
  ducky: Ducky,
  catalog: Catalog,
  { id, sourceId }: { id?: string; sourceId?: string } = {},
) {
  const { kept, projects } = ducky;
  // Read before Git answers, so that a slow answer never drops a newer mark.
  const marks = kept.list();
  const { repositories, errors, folders, unlisted } = await findRepositories(
    catalog,
    projects,
  );
  if (!id)
    for (const { rows } of repositories)
      for (const mark of marks)
        if (mark.root === rows[0].id && !rows.some((r) => r.id === mark.id))
          kept.forget(mark.id);
  const context = {
    ducky,
    catalog,
    agents: await ducky.linkedAgents(catalog),
    fresh: !!id,
    assignments: projects.allAssignments(),
    publications: projects.publications(),
    linked: new Set(projects.all().map((p) => p.workspaceId)),
    designAt: await openPlaces(ducky),
    folders,
    unlisted,
  };
  const found = await Promise.all(
    repositories
      .filter((r) => !sourceId || r.sourceIds.includes(sourceId))
      .map((r) => ({
        ...r,
        rows: id ? r.rows.filter((row) => row.id === id) : r.rows,
      }))
      .filter((r) => r.rows.length)
      .map((r) => checkRepository(context, r)),
  );
  return {
    // Read last, because the owner can choose while GitHub answers.
    worktrees: found
      .flatMap((r) => r.rows)
      .map((w) => ({ ...w, kept: kept.has(w.id) })),
    errors,
    // A tool that is down can hide any project.
    silent: catalog.errors.length
      ? [...projects.enabled()]
      : found.flatMap((r) => r.silent),
  };
}

// A reviewer can know only the pull request. Its task is the one of the worktree where
// the pull request was made.
function shareTasks(rows: Checked[]) {
  const tasks = new Map<string, string[]>();
  for (const { owners } of rows)
    for (const pull of owners?.pulls ?? [])
      tasks.set(pull, [...(tasks.get(pull) ?? []), ...owners!.tasks]);
  return rows.map((row) =>
    row.taskIds?.length
      ? row
      : {
          ...row,
          taskIds: [
            ...new Set(
              row.owners?.pulls.flatMap((pull) => tasks.get(pull) ?? []),
            ),
          ],
        },
  );
}

// Of every project, or only of this one.
export async function listWorktrees(
  ducky: Ducky,
  sourceId?: string,
): Promise<Listing> {
  const { worktrees, errors, silent } = await check(
    ducky,
    await ducky.directory(),
    { sourceId },
  );
  // The page keeps its last list after a failure, and an empty one would replace it.
  if (sourceId && !worktrees.length)
    throw new Refusal(
      502,
      errors.find((e) => e.sourceId === sourceId)?.reason ??
        "Git lists no worktree in this project. Check its folder.",
    );
  return {
    list: worktreeList.parse({
      worktrees: shareTasks(worktrees),
      // The other projects have their own page.
      errors: sourceId ? [] : errors,
    }),
    silent,
  };
}

const chosen = "You chose to keep it.";

function refusal(row: Checked, { head, group }: WorktreeRemoval) {
  const missing = group === "missing";
  if (missing && !row.missing) return "Its folder is back.";
  if (!missing && row.missing) return "Its folder is gone.";
  if (row.head !== head) return "Its commit changed.";
  if (row.kept && !missing) return chosen;
  if (row.removable) return;
  if (row.note) return row.note;
  if (row.files) return "It has files that are not committed.";
  if (row.commits) return "It has commits that are not on GitHub.";
  if (row.pr) return "Its pull request is open.";
  return noteOf(row.standing) ?? "It was used in the last 7 days.";
}

// GitHub took a while to answer. Git keeps new files by itself, but not the rest.
async function changed(
  { designs, directory, kept, projects }: Ducky,
  { id, path, root, head, missing }: Checked,
) {
  const catalog = await directory();
  const row = (await worktrees(root)).get(path);
  if (!row || row.head !== head) return "Its commit changed.";
  if (row.locked) return "It is locked in Git.";
  if ((await isGone(id)) !== missing) return "Its folder changed.";
  if (catalog.errors.length && !missing) return uncheckedTools(catalog);
  if (busy(catalog, id, projects.allAssignments(), projects.publications()))
    return worktreeReasons.occupied;
  if (projects.all().some((p) => p.workspaceId === id))
    return "A project in Ducky uses it.";
  const design = missing
    ? undefined
    : (await openPlaces({ designs, projects }))({ id, branch: row.branch });
  if (design) return design;
  // From another device.
  if (!missing && kept.has(id)) return chosen;
}

// A tool that stopped halfway leaves a folder without some of its files.
const isWhole = (id: string) =>
  readStatus(id).then(
    ({ files }) => !files.some((file) => file.slice(0, 2).includes("D")),
    () => false,
  );

export function removeWorktree(
  ducky: Ducky,
  request: WorktreeRemoval,
): Promise<Removed> {
  const stayed = (reason: string): Removed => ({ state: "stayed", reason });
  const unsure = (reason: string): Removed => ({
    state: "unconfirmed",
    reason,
  });
  return alone(request.id, async () => {
    const found = await ducky
      .directory()
      .then((catalog) => check(ducky, catalog, { id: request.id }))
      .catch(() => undefined);
    if (!found)
      return stayed(
        "Ducky could not check this worktree, so it kept it. Try again.",
      );
    const [row] = found.worktrees;
    if (!row)
      return stayed(
        found.errors.length
          ? "Ducky could not read all the projects, so it kept this worktree. Try again."
          : "Git does not list this worktree in a project of Ducky. Refresh the page.",
      );
    const reason =
      refusal(row, request) ??
      (await changed(ducky, row).catch(
        () => "Ducky could not check it again.",
      ));
    if (reason) return stayed(reason + " Ducky kept this worktree.");

    const { path, root, tool } = row;
    const orchestrator = ducky.services.orchestrators.find(
      (o) => o.id === tool?.id,
    );
    // The answer proves nothing. Only the folder and the list of Git do.
    await (
      tool && orchestrator
        ? orchestrator.removeWorktree(tool.path)
        : execute("git", ["worktree", "remove", path], {
            ...options,
            cwd: root,
            timeout: removeTimeout,
          })
    ).catch(() => {});
    const name = tool ? orchestratorNames[tool.id] : "Git";
    try {
      const listed = (await worktrees(root)).has(path);
      const gone = await isGone(path);
      if (!listed && gone) {
        ducky.kept.forget(row.id);
        return { state: "removed" };
      }
      if (listed && !gone && !(await isWhole(row.id)))
        return unsure(
          `${name} did not finish, and some files are deleted. Check ${row.id}.`,
        );
      if (listed && gone === row.missing)
        return stayed(
          tool
            ? `${name} did not remove it. Check it in ${name}, then refresh the page.`
            : `${name} did not remove it. Run git worktree remove in a terminal to see why.`,
        );
      return unsure(
        listed
          ? "Its folder is gone, but Git still lists it. Refresh the page."
          : `Git does not list it any more, but its folder is still there. Check ${row.id}.`,
      );
    } catch {
      return unsure(
        `Ducky could not confirm that ${name} removed it. Refresh the page.`,
      );
    }
  });
}

// Only Git answers, so the page does not wait for the tools and GitHub.
export function keepWorktree(
  { kept, projects }: Pick<Ducky, "kept" | "projects">,
  request: WorktreeKeeping,
): Promise<Answer> {
  const { id } = request;
  // In order, so that the last choice stays.
  return alone("keep " + id, async () => {
    if (!request.kept) {
      kept.forget(id);
      return ok();
    }
    let unlisted = false;
    const lists = await Promise.all(
      [...projects.enabled()].filter(isAbsolute).map((source) =>
        listRows(source).catch(() => {
          unlisted = true;
          return [];
        }),
      ),
    );
    const rows = lists.find((rows) => rows.some((row) => row.id === id));
    if (rows) {
      kept.keep({ id, root: rows[0].id });
      return ok();
    }
    return unlisted
      ? refuse(
          502,
          "Git could not list the worktrees of every project, so Ducky did not mark this one. Check the folders of your projects, then try again.",
        )
      : refuse(
          409,
          "Git does not list this worktree in a project of Ducky. Refresh the page.",
        );
  });
}
