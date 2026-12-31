import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { withServices } from "../shared/services.ts";
import { folder } from "../testing/folder.ts";
import { diskHere } from "./computers/disk.ts";
import { type Git } from "./git.ts";
import { type GuardedTool } from "./orchestrators/guarded.ts";
import { type Catalog, type Orchestrator } from "./orchestrators/index.ts";
import { createReading } from "./reading.ts";
import { NotStarted } from "./refusal.ts";
import { type Author, memory } from "./repositories.fixture.ts";
import { type Services } from "./services.ts";
import { openStores } from "./storage/index.ts";

// How the pretend tools of `workflows.fixture.ts` make a worktree without an agent.

type State = {
  suffix: string;
  workspaces: {
    path: string;
    root: string;
    name: string;
    handle: string;
    only?: OrchestratorId;
  }[];
};

type Making = {
  asked: { tool: OrchestratorId; base: string; branch: string; path: string }[];
  // What the next one does. "nothing": the tool says that it made nothing. "lost": it made
  // the worktree, and nobody hears the answer. "late": the same, once `finish` is called.
  next?: "late" | "lost" | "nothing";
  finish?: () => void;
  // Before the next one is there.
  wait?: Promise<unknown>;
};

const all = new WeakMap<State, Making>();

export function makingIn(state: State) {
  const known = all.get(state) ?? { asked: [] };
  all.set(state, known);
  return known;
}

export const makeWorkspace =
  (
    tool: OrchestratorId,
    { state, trees }: { state: State; trees: string },
    on: Pick<Author, "addWorktree"> = memory,
  ): Orchestrator["createWorkspace"] =>
  async ({ root }, base, branch, title) => {
    const making = makingIn(state);
    const { next } = making;
    making.next = undefined;
    const path = join(trees, branch.replaceAll("/", "-"));
    making.asked.push({ tool, base, branch, path });
    await making.wait;
    if (next === "nothing") throw new NotStarted("It made nothing.");
    const finish = () => {
      const made = { create: branch + state.suffix, from: base };
      on.addWorktree(root, path, made);
      // Another tool does not know it.
      state.workspaces.push({
        ...{ path, root, name: title, handle: path, only: tool },
      });
    };
    if (next === "late") making.finish = finish;
    else finish();
    if (next) throw Error("private");
    return { id: path, name: title };
  };

// A checkout whose reading folder a test uses without a server, in memory or with the real Git.
export function bench(on: Author & { git: Git } = memory) {
  const tmp = folder("reading");
  const [github, root, trees] = ["github", "app", "trees"].map((name) =>
    join(tmp, name),
  );
  mkdirSync(trees);
  const write = (cwd: string, files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(cwd, name), text);
  };
  on.init(github);
  // The latest code, which the checkout then knows. Gives its commit.
  const publish = (files: Record<string, string>) => {
    write(github, files);
    on.add(github);
    const commit = on.commit(github, "Work " + Object.keys(files).join());
    if (existsSync(root)) on.fetch(root);
    return commit;
  };
  const first = publish({ "one.txt": "1\n", ".gitignore": "*.log\n" });
  on.init(root, "git@github.com:example/app.git");
  on.connect(root, github);
  on.fetch(root);
  on.setDefault(root, "main");
  on.reset(root, "origin/main");

  type Row = Pick<Catalog["agents"][number], "id" | "status"> & {
    path: string;
  };
  const state = {
    suffix: "",
    workspaces: [
      { path: root, root, name: "Main", handle: "main" },
    ] as State["workspaces"],
    agents: [] as Row[],
    // The tools that do not answer.
    down: [] as OrchestratorId[],
    fails: false,
    away: [] as Catalog["away"],
  };
  const directory = async () => {
    if (state.fails) throw Error("private");
    const workspaces: Catalog["workspaces"] = new Map();
    for (const { handle, name, only, path } of state.workspaces) {
      const both = only ? [only] : (["paseo", "orca"] as const);
      const handles = Object.fromEntries(both.map((tool) => [tool, handle]));
      workspaces.set(path, { root, name, handles });
    }
    const at = new Date().toISOString();
    return {
      ...{
        workspaces,
        away: state.away,
        errors: state.down,
        reasons: {},
        absent: [],
      },
      agents: state.agents.map(({ path, ...agent }) => ({
        ...{ ...agent, updatedAt: at, workspace: { id: path, name: "" } },
      })),
      working: [],
    } as unknown as Catalog;
  };
  const stores = openStores();
  const project: DuckyProject = withServices({
    ...{ id: crypto.randomUUID(), name: "App", repository: "example/app" },
    ...{ sourceId: root, workspaceId: root, workspaceName: "Main" },
    tasks: { tracker: "github" },
  });
  stores.projects.enable(root);
  stores.projects.save(project);
  const services = { git: on.git, disk: diskHere } as Services;
  const deps = { services, stores, directory };
  let reading = createReading(deps);
  const toolOf = (id: OrchestratorId) =>
    ({
      id,
      createWorkspace: makeWorkspace(id, { state, trees }, on),
    }) as unknown as GuardedTool;

  const b = {
    ...{
      ...{ first, github, on, project, publish, root, state, stores },
      write,
    },
    making: makingIn(state),
    latest: () => reading.latest(project),
    // As after a restart, which forgets all but the stores.
    restart: () => void (reading = createReading(deps)),
    folder: (tool: OrchestratorId = "paseo") => stores.reading.of(root, tool),
    // The worktrees beside the main one.
    trees: async () => [...(await on.git.worktrees(root))].slice(1),
    // A launch that the page knows, with its agent if it has one.
    launched(
      profile: ProfileId,
      { agent = true, ...more }: Partial<Assignment> & { agent?: boolean },
    ) {
      const requestId = more.requestId ?? crypto.randomUUID();
      const agentId = "agent-" + requestId;
      const record = {
        ...{ requestId, profile, agentId, projectId: project.id },
        ...{ orchestrator: "paseo", provider: "codex", status: "started" },
        ...{ createdAt: new Date().toISOString(), ...more },
      } as Assignment;
      assert.ok(stores.projects.reserve(record, requestId));
      const path = more.worktreeId ?? more.workspaceId;
      if (agent && path)
        state.agents.push({ id: agentId, status: "running", path });
      return requestId;
    },
    // One look, which works until `over`.
    async look(
      commit: string,
      {
        listed = true,
        tool = "paseo" as OrchestratorId,
        requestId = crypto.randomUUID() as string,
        // The checkout of another project.
        at = root,
        // Runs between the choice of the place and the start.
        before = () => {},
      } = {},
    ) {
      const ref = { root: at, name: "App", handle: "app" };
      return reading.use(
        { requestId, root: at, commit, tool: toolOf(tool), ref },
        async ({ commit, room }) => {
          before();
          const found = await room?.find();
          stores.garden.looks.add({
            ...{ id: requestId, projectId: project.id, pulls: [], commit },
            createdAt: new Date().toISOString(),
            state: { kind: "working" },
          });
          b.launched("cleanup-finder", {
            ...{ requestId, agent: listed, worktreeId: room?.id },
          });
          return { requestId, commit, path: room?.id, agents: found?.agents };
        },
      );
    },
    // Where a start with this ID would go, without the start.
    place: (commit: string, requestId: string) =>
      reading.use(
        {
          ...{ requestId, root, commit, tool: toolOf("paseo") },
          ref: { root, name: "App", handle: "app" },
        },
        async ({ room }) => room && { path: room.id, ...(await room.find()) },
      ),
    over({ requestId }: { requestId: string }) {
      const agent = state.agents.find((a) => a.id === "agent-" + requestId);
      if (agent) agent.status = "idle";
      stores.garden.looks.change(requestId, ["working"], {
        state: { kind: "empty", at: new Date().toISOString() },
      });
    },
    // A look that worked and is over, for the path of its folder.
    async settled(commit: string) {
      const look = await b.look(commit);
      b.over(look);
      assert.ok(look.path);
      return look.path;
    },
  };
  return b;
}

export type Bench = ReturnType<typeof bench>;
