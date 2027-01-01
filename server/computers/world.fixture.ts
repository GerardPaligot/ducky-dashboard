import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type SavedComputer } from "../../shared/schema/computers.ts";
import { type RelayAnswer } from "../../shared/schema/relay.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import {
  type KnownAccount,
  type LaunchInput,
  type Orchestrator,
} from "../orchestrators/index.ts";
import {
  type Inventory,
  type InventoryAgent,
} from "../orchestrators/inventory.ts";
import { type FoundSkill, type SkillsAsked } from "../orchestrators/tools.ts";
import { together } from "../orchestrators/together.ts";
import { folder } from "../../testing/folder.ts";
import { openRecords } from "../records.ts";
import { type Adapter } from "../sources/roles.ts";
import { usualTools } from "../services.fixture.ts";
import { world } from "../workflows.fixture.ts";
import { ComputerSlow } from "./away.ts";
import { createChecks } from "./check.ts";
import { diskOf } from "./disk-there.ts";
import { diskHere } from "./disk.ts";
import { gitOf } from "./git.ts";
import { type Command } from "./run.ts";
import {
  computersWith,
  joinedLinux,
  linux,
  pretend,
} from "./pretend.fixture.ts";

type RelayPairing = RelayAnswer["pairings"][number];

const pairingOf = ({ name, pairing }: SavedComputer): RelayPairing => ({
  ...{ id: pairing!, name, kind: "run", isHere: true },
  pairedAt: new Date(0).toISOString(),
});

type World = Awaited<ReturnType<typeof world>>;

// The world of the workflows, whose project also has a folder on another computer. Its agent
// tools there have rows of their own.

export async function farWorld(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool: OrchestratorId = "paseo",
  // One that is joined comes through the relay, and never had SSH.
  // With `isAlone`, no agent tool is installed on this Mac. Without `runs`, the project still runs on this Mac. A `bare` one is not there yet.
  {
    bare = false,
    hasOwnChecks = true,
    isAlone = false,
    isJoined = false,
    runs = true,
    w: made,
  }: {
    bare?: boolean;
    // Without them, Ducky makes its real ones.
    hasOwnChecks?: boolean;
    isAlone?: boolean;
    isJoined?: boolean;
    runs?: boolean;
    w?: World;
  } = {},
) {
  const w = made ?? (await world(t, settings, tool));
  const there = pretend(isJoined ? joinedLinux : linux);
  // Those that the relay knows.
  const pairings: RelayPairing[] = isJoined ? [pairingOf(joinedLinux)] : [];
  const { computer, repositories } = there;
  const computers = computersWith(there);
  t.after(() => computers.close());
  there.ready();
  const [root, github] = ["/srv/app", "/srv/github"].map(there.folder);
  repositories.init(there.path(github));
  repositories.commit(there.path(github), "base");
  repositories.init(there.path(root), "git@github.com:example/app.git");
  repositories.connect(there.path(root), there.path(github));
  repositories.fetch(there.path(root));
  repositories.setDefault(there.path(root), "main");

  type Row = InventoryAgent & { tool: OrchestratorId };
  const state = {
    // Those that each tool there knows.
    projects: { paseo: bare ? [] : [root], orca: bare ? [] : [root] } as Record<
      OrchestratorId,
      string[]
    >,
    // No agent tool is installed on this Mac.
    isAlone,
    // What a tool there does with a new one.
    adds: true,
    agents: [] as Row[],
    workspaces: (bare
      ? []
      : [
          { path: root, root, name: "Main", handle: root },
        ]) as Inventory["workspaces"],
    started: [] as LaunchInput[],
    sent: [] as { id: string; prompt: string }[],
    // By its ID, which is also its owner, or a whole one.
    accounts: ["codex", "claude"] as (string | KnownAccount)[],
    tools: usualTools,
    // Its accounts cannot be read.
    unread: false,
    // The accounts that its agents started with, in order.
    used: [] as string[],
    // What the account there has. Undefined when it has every skill.
    skills: undefined as string[] | undefined,
    // The plugin of those that it lacks is only turned off, or its files cannot be read.
    lacks: "missing" as FoundSkill | "unread",
    completed: true,
    // The computer answers, and this agent tool there does not.
    silent: undefined as OrchestratorId | undefined,
    // The same, and the list of this one is only late.
    slow: undefined as OrchestratorId | undefined,
    said: "Done.",
    // The answer to the next start gets lost: before it does something, once the agent is
    // there, or between its worktree and its agent. With "late", the agent is there too, and
    // the answer comes too late.
    loses: undefined as "before" | "after" | "between" | "late" | undefined,
    starts: 0,
    // The next message or stop does its work, and its answer comes too late.
    late: false,
    stopped: [] as string[],
  };
  const now = () => new Date().toISOString();
  const set = (id: string, change: Partial<InventoryAgent>) =>
    Object.assign(
      state.agents.find((a) => a.id === id)!,
      {
        updatedAt: now(),
        ...change,
      },
    );
  // Each question goes over the connection, so the switches of `there` count for it.
  // Two questions can be open at the same time, and each has its own answer.
  const answers = new WeakMap<Command, () => void>();
  const ask = async <T>(id: OrchestratorId, answer: () => T): Promise<T> => {
    let found: { value: T } | undefined;
    const command: Command = { argv: [id] };
    answers.set(command, () => (found = { value: answer() }));
    there.programs[id] = (asked) => {
      const own = answers.get(asked);
      // A question of the real checks, about its daemon.
      if (!own) return { serverId: "one", home: "~/.paseo" };
      own();
      return {};
    };
    await there.link.run(command);
    return found!.value;
  };
  const work = (
    id: OrchestratorId,
    path: string,
    { account, prompt, provider, requestId }: LaunchInput,
  ) => {
    const agentId = "far-" + requestId;
    state.agents.push({
      ...{ id: agentId, tool: id, provider, account },
      ...{ title: "Work", parsableTitle: "", status: "running" },
      ...{ updatedAt: now(), cwd: path, path, reusable: true, unread: false },
      launchId: requestId,
    });
    state.started.push({ prompt, requestId } as LaunchInput);
    state.used.push(account);
    return { agentId, account };
  };
  const begins = () => {
    const { loses } = state;
    state.loses = undefined;
    state.starts++;
    if (loses) there.state.lost = loses === "between" ? "after" : loses;
    return loses;
  };
  const acts = () => {
    if (state.late) there.state.lost = "late";
    state.late = false;
  };
  const inventory = (id: OrchestratorId) => ({
    projects: state.projects[id].map((root) => ({
      ...{ root, name: "App", handle: root, git: true },
    })),
    workspaces: structuredClone(state.workspaces),
    agents: state.agents
      .filter((a) => a.tool === id)
      .map(({ tool: _, ...agent }) => agent),
    busy: [],
  });
  const far = (id: OrchestratorId) =>
    ({
      id,
      inventory: () =>
        ask(id, () => {
          if (state.slow === id) throw new ComputerSlow(computer);
          if (state.silent === id) throw Error("The tool did not answer.");
          return inventory(id);
        }),
      async addProject(root: string) {
        if (!state.adds) throw Error("It refused.");
        state.projects[id].push(root);
        if (!state.workspaces.some((w) => w.path === root))
          state.workspaces.push({
            path: root,
            root,
            name: "Main",
            handle: root,
          });
      },
      tools: () => state.tools(),
      accounts: () =>
        ask(id, () => {
          if (state.unread) throw Error("private");
          return state.accounts.map((one) =>
            typeof one === "string"
              ? { id: one, name: one, usable: true, owner: one }
              : one,
          );
        }),
      models: async () => [],
      createWorkspace: (
        _: unknown,
        base: string,
        branch: string,
        name: string,
      ) =>
        ask(id, () => {
          const path = there.folder("/srv/trees/" + branch.split("/").at(-1));
          repositories.addWorktree(there.path(root), there.path(path), {
            ...{ create: branch, from: base },
          });
          state.workspaces.push({ path, root, name, handle: path });
          return { id: path, name };
        }),
      async launchIn(
        path: string,
        input: LaunchInput,
        ready: () => Promise<void>,
      ) {
        await ready();
        begins();
        return ask(id, () => work(id, path, input));
      },
      async launch(
        _: unknown,
        base: string,
        branch: string,
        input: LaunchInput,
        ready?: () => Promise<void>,
      ) {
        await ready?.();
        const loses = begins();
        return ask(id, () => {
          const path = there.folder("/srv/trees") + "/" + input.requestId;
          repositories.addWorktree(there.path(root), there.path(path), {
            ...{ create: branch, from: base },
          });
          state.workspaces.push({ path, root, name: "New", handle: path });
          if (loses === "between") return { agentId: "", workspaceId: path };
          return { ...work(id, path, input), workspaceId: path };
        });
      },
      async send(
        agent: { id: string },
        prompt: string,
        ready: () => Promise<void>,
      ) {
        await ready();
        acts();
        return ask(id, () => {
          state.sent.push({ id: agent.id, prompt });
          set(agent.id, { status: "running" });
          return { account: "codex" };
        });
      },
      stop(agent: { id: string }) {
        acts();
        return ask(id, () => void state.stopped.push(agent.id));
      },
      rename: async () => {},
      worktrees: async () => [],
      completed: () => ask(id, () => state.completed),
      answer: () => ask(id, () => ({ text: state.said, whole: true })),
      records: (ids: string[]) =>
        ask(id, () =>
          ids
            .filter((one) => state.agents.some((a) => a.id === one))
            .map((agentId) => ({
              ...{ agentId, provider: "claude", sessions: [agentId] },
            })),
        ),
      asker: async () => ({ sure: true }),
      skills: async ({ names }: SkillsAsked): Promise<FoundSkill[]> =>
        names.map((name) => {
          if (state.skills?.includes(name) !== false) return "there";
          if (state.lacks === "unread") throw Error("private");
          return state.lacks;
        }),
    }) as unknown as Orchestrator;
  const disk = diskOf(diskHere, computers.disk);
  Object.assign(w.services, {
    computers,
    relay: { look: () => ({ allow: "", state: "ready", pairings }) },
    // Those of the real services would ask this Mac.
    checks: hasOwnChecks
      ? createChecks(
          computers,
          new Map<string, Pick<Adapter, "elsewhere">>([
            [
              "github",
              {
                elsewhere: {
                  check: { what: "Code", help: () => "", run: async () => {} },
                  clone: (repository, folder) => ["gh", repository, folder],
                },
              },
            ],
            [
              tool,
              {
                elsewhere: {
                  check: { what: "Tool", help: () => "", run: async () => {} },
                },
              },
            ],
          ]),
        )
      : undefined,
    orchestrators: w.services.orchestrators.map((here) =>
      together(
        {
          ...{ records: async () => [], stop: async () => {}, ...here },
          inventory: async (...asked) =>
            state.isAlone ? null : here.inventory(...asked),
          async accounts(...asked) {
            if (state.isAlone) throw Error("private");
            return here.accounts(...asked);
          },
        } as Orchestrator,
        computers,
        () => far(here.id),
      ),
    ),
    disk,
    records: openRecords(disk, folder("records"), () => there.there.home),
    git: gitOf(w.services.git, computers.git),
  });
  const save = () =>
    w.sql(
      "INSERT INTO checkouts VALUES (?,?,?,?,?)",
      ...[w.root, computer, `${computer}:${root}`, `${computer}:${root}`],
      runs ? "1" : "0",
    );
  await w.restart(bare ? undefined : save);
  await w.observe();
  return {
    ...{ computer, computers, pairings, root, set, there, w },
    // The far rows, as they are now.
    state,
    // What the form sends for a start there.
    onIt: (more: Partial<ApprovedLaunch> = {}) =>
      w.approved({ computer, ...more }),
    // The agent of a launch leaves a commit in its worktree there, and ends.
    write({ requestId }: ApprovedLaunch) {
      const path = there.path("/srv/trees/" + requestId);
      state.said = "Ready for review: " + repositories.commit(path, "Work");
      w.pass(1);
      set("far-" + requestId, { status: "done", unread: true });
    },
    async start(request: ApprovedLaunch) {
      const answer = await w.post("launch", request);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      return request;
    },
  };
}
