// The reading folder: one worktree for each checkout and agent tool, without a branch, where
// the looks at a whole project read. Only this file decides about it. Ducky moves it only
// after a proof that it has nothing to lose, and an answer that is missing starts nothing.
import { randomUUID } from "node:crypto";
import { codeName } from "../services/index.ts";
import { isNumbered, justLaunched } from "../shared/launch.ts";
import { computerOf } from "../shared/places.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Facts, listRows, readFolder, type Row } from "./cleanup-git.ts";
import { workspacesOf } from "./cleanup-list.ts";
import { isGone } from "./computers/disk.ts";
import { latestDefault } from "./default-branch.ts";
import { awayFrom } from "./linked.ts";
import { rootAt } from "./located.ts";
import { isLook, isLooking } from "./looks.ts";
import { uncheckedTools } from "./messages.ts";
import { type GuardedTool } from "./orchestrators/guarded.ts";
import { real, type Catalog, type SourceRef } from "./orchestrators/index.ts";
import { NotStarted, Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { type ReadingFolder } from "./storage/reading.ts";
import { alone, busy } from "./worktrees.ts";

export type Room = {
  // The real path.
  id: string;
  // Asks again just before the start. Throws when something changed.
  find(): Promise<{ handle: string; agents: string[] }>;
};

// Where a look starts. Without a room, in a new worktree of its own at this commit.
export type Spot = { commit: string; room?: Room };

export type Asked = {
  requestId: string;
  root: string;
  commit: string;
  tool: GuardedTool;
  ref: SourceRef;
};

type Verdict = "apart" | "create" | "move" | "retire" | "share";

const silence = (why: string) =>
  new NotStarted("Nothing was started. " + why, true);

const unread = "Git could not read the reading folder. Try again.";

// A failure of Git or of the disk is never an answer.
const sure = <T>(answer: Promise<T>) =>
  answer.catch(() => {
    throw silence(unread);
  });

export function createReading({
  directory,
  services,
  stores,
}: {
  services: Services;
  stores: Pick<
    Stores,
    "compass" | "garden" | "lessons" | "projects" | "reading"
  >;
  // Every tool, because the agents of any of them can work there.
  directory: () => Promise<Catalog>;
}) {
  const { projects, reading } = stores;

  const rowsOf = (root: string) => sure(listRows(services, root));

  // What every tool says now, when nothing is missing for this folder.
  async function listed(path: string) {
    const catalog = await directory().catch(() => {
      throw silence("The agent tools did not answer. Try again.");
    });
    if (catalog.errors.length) throw silence(uncheckedTools(catalog));
    const away = awayFrom(catalog, computerOf(path));
    if (away) throw silence(away.reason);
    return catalog;
  }

  // Who works there. This launch must not make the folder look busy.
  function worksThere(catalog: Catalog, path: string, requestId: string) {
    const all = projects
      .allAssignments()
      .filter((a) => a.requestId !== requestId);
    const publications = projects.publications();
    const others = all.filter((a) => !isLook(a));
    const asked = new Set([
      ...others.flatMap((a) => [a.agentId, a.existingAgentId]),
      ...publications.map((p) => p.agentId),
    ]);
    const here = all.filter((a) => a.worktreeId === path);
    const mates = new Set(
      here.flatMap(({ agentId }) =>
        agentId && !asked.has(agentId) ? agentId : [],
      ),
    );
    return {
      other: busy(catalog, path, others, publications, mates),
      look:
        busy(catalog, path, all, publications) ||
        // Its tool can list its agent late.
        here.some((a) => isLooking(stores, a)),
    };
  }

  // Whether the folder is what a look at this commit expects.
  async function isAt(path: string, row: Row | undefined, commit: string) {
    const { git } = services;
    const { head } = await sure(git.placeOf(path));
    const { files, partial } = await sure(git.statusOf(path));
    return head === commit && !row?.branch && !files.length && !partial;
  }

  // Whether something there would be lost. Nobody works there.
  async function hasWork(root: string, row: Row, commit: string) {
    const facts: Facts = {
      ...{ ...row, missing: false, running: false, submodules: false },
      ...{ agents: [], pushes: [], names: [], hidden: 0 },
    };
    const common = services.git.sharedFolderOf(root);
    // A folder without its .git file needs no answer.
    common.catch(() => {});
    await sure(readFolder(services, root, common, facts));
    return (
      !!(facts.problem || facts.files || facts.hidden) ||
      (await sure(services.git.countBeyond(root, row.head, commit))) !== 0
    );
  }

  const stillMaking = (tool: GuardedTool) =>
    silence(
      `${orchestratorNames[tool.id]} can still be making the reading folder. Try again in a few minutes.`,
    );

  // The first line that fits decides.
  async function judge(
    { commit, requestId, root, tool }: Asked,
    folder: ReadingFolder,
    path: string,
  ): Promise<{ verdict: Verdict; row?: Row }> {
    const catalog = await listed(path);
    const row = (await rowsOf(root)).find((r) => r.id === path);
    const gone = await sure(isGone(services.disk, path));
    if (!row || gone) return { verdict: "create" };
    if (
      row.locked ||
      row.main ||
      (row.branch && !isNumbered(folder.branch, row.branch)) ||
      workspacesOf(projects).has(path)
    )
      return { verdict: "retire" };
    if (!catalog.workspaces.get(path)?.handles[tool.id]) {
      if (justLaunched(folder)) throw stillMaking(tool);
      return { verdict: "create" };
    }
    const works = worksThere(catalog, path, requestId);
    if (works.other) return { verdict: "apart" };
    if (works.look)
      return {
        verdict: (await isAt(path, row, commit)) ? "share" : "apart",
      };
    return {
      verdict: (await hasWork(root, row, commit)) ? "retire" : "move",
      row,
    };
  }

  // Whether the folder is at the commit now. False when Git refused and nothing moved.
  async function move({ commit, root }: Asked, row: Row) {
    if (row.head === commit && !row.branch) return true;
    try {
      await services.git.detachAt(row.id, commit);
      return true;
    } catch {
      // Its answer can also be lost, so only the folder says what happened.
      const now = (await rowsOf(root)).find((r) => r.id === row.id);
      if (await isAt(row.id, now, commit)) return true;
      const { files, partial } = await sure(services.git.statusOf(row.id));
      if (
        now?.head === row.head &&
        row.head !== commit &&
        !files.length &&
        !partial
      )
        return false;
      throw silence("Git could not move the reading folder. Try again.");
    }
  }

  const roomAt = (
    { commit, requestId, root, tool }: Asked,
    path: string,
  ): Room => ({
    id: path,
    async find() {
      const catalog = await listed(path);
      const row = (await rowsOf(root)).find((r) => r.id === path);
      const handle = catalog.workspaces.get(path)?.handles[tool.id];
      if (!handle)
        throw silence(
          `${orchestratorNames[tool.id]} does not list the reading folder yet. Try again in a few minutes.`,
        );
      if (
        row?.head !== commit ||
        row.branch ||
        worksThere(catalog, path, requestId).other
      )
        throw silence("The reading folder changed meanwhile. Try again.");
      const agents = catalog.agents.filter((a) => a.workspace.id === path);
      return { handle, agents: agents.map((a) => a.id) };
    },
  });

  async function create<T>(asked: Asked, start: (spot: Spot) => Promise<T>) {
    const { commit, ref, root, tool } = asked;
    // Saved before the tool is asked, so that a restart finds what it made.
    const folder: ReadingFolder = {
      ...{ root, tool: tool.id, path: null },
      branch: "ducky/reading-" + randomUUID().slice(0, 8),
      createdAt: new Date().toISOString(),
    };
    reading.save(folder);
    const made = await tool
      .createWorkspace(ref, commit, folder.branch, "Reading folder")
      .catch((error: unknown) => {
        const name = orchestratorNames[tool.id];
        if (!(error instanceof NotStarted))
          // It can have made the folder all the same, so the next look searches for it.
          throw silence(
            `${name} did not confirm that it made the reading folder. Try again in a few minutes.`,
          );
        reading.forget(root, tool.id);
        throw silence(
          error.message || `${name} could not make the reading folder.`,
        );
      });
    const path = await real(services.disk, made.id);
    reading.save({ ...folder, path });
    return alone(path, async () => {
      // A setup of the project can write files there, which is no reason for another one.
      await services.git.detachAt(path, commit).catch(() => {
        throw silence("Git could not prepare the reading folder. Try again.");
      });
      return start({ commit, room: roomAt(asked, path) });
    });
  }

  // The path of a folder whose creation was cut off, or nothing when there is none.
  async function adopt({ root, tool }: Asked, folder: ReadingFolder) {
    const row = (await rowsOf(root)).find((r) =>
      isNumbered(folder.branch, r.branch),
    );
    if (row) reading.save({ ...folder, path: row.id });
    else if (justLaunched(folder)) throw stillMaking(tool);
    return row?.id;
  }

  return {
    // Gets the latest default branch, then gives its commit.
    async latest(project: DuckyProject): Promise<string> {
      const { git } = services;
      const root = rootAt(projects, project);
      const fail = (error: unknown): never => {
        throw new Refusal(
          502,
          "Ducky could not get the latest code, so nothing started. " +
            explain(codeName(project.repository), error),
        );
      };
      const found = await latestDefault(git, { ...project, root }).catch(fail);
      if ("reason" in found) throw new Refusal(502, found.reason);
      return git.commitAt(root, found.base).catch(fail);
    },
    // Calls `start` once at most. The turn of the folder is always inside the one of its row,
    // and a removal takes only the first, so the two never wait for each other.
    use: <T>(asked: Asked, start: (spot: Spot) => Promise<T>): Promise<T> =>
      alone(`reading ${asked.root} ${asked.tool.id}`, async () => {
        const { commit, root, tool } = asked;
        const folder = reading.of(root, tool.id);
        const path = folder && (folder.path ?? (await adopt(asked, folder)));
        if (!path) return create(asked, start);
        const found = await alone(path, async () => {
          const { row, verdict } = await judge(asked, folder, path);
          if (verdict === "apart") return { done: await start({ commit }) };
          if (
            verdict === "share" ||
            (verdict === "move" && (await move(asked, row!)))
          )
            return { done: await start({ commit, room: roomAt(asked, path) }) };
        });
        // A folder that is there becomes a normal worktree, with all that is in it.
        return found ? found.done : create(asked, start);
      }),
  };
}

export type Reading = ReturnType<typeof createReading>;
