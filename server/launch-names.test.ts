import "../testing/setup.ts";
import { checkout } from "./fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { kindFor } from "../shared/schema/kinds.ts";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { globalPrompt, launchBranch } from "../shared/launch.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { withServices } from "../shared/services.ts";

const tools = ["paseo", "orca"] as const;

// The overview finds a pull request in a title only for an agent in a checkout. Each test
// gets it anew.
function followed() {
  rmSync(join(checkout, ".git"), { recursive: true });
  memory.init(checkout);
  return fixture(checkout);
}
const issue = "example/app#137";

// A checkout with a project of Asana and one of GitHub, and a bot that reviews.
async function world(t: TestContext, f: Fixture = fixture()) {
  f.state.tasks.push({ id: issue, title: "Fix PR #12", url: "" });
  const s = await serve(t, f);
  const [{ id: issues }] = link(f.state.dbPath, [
    withServices({
      ...{ name: "Issues", repository: "example/app", sourceId: f.root },
      ...{ workspaceId: f.root, workspaceName: "Base" },
      tasks: { tracker: "github" },
    }),
  ]);
  const hire = async (
    name: string,
    use: ProfileId = "reviewer",
    id: string = crypto.randomUUID(),
  ) => {
    const bot: Bot = {
      ...{ id, sourceId: f.root, name, kind: kindFor(use) },
      ...{ picture: "cat", comments: false, instructions: "Be brief." },
      settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    };
    const { status } = await s.post("bots", { type: "save", bots: [bot] });
    assert.equal(status, 200);
    return { id: bot.id, instructions: bot.instructions };
  };
  const start = async (more: Partial<LaunchRequest>) => {
    const value = await s.request({
      projectId: more.taskId === issue ? issues : s.projectId,
      ...more,
    });
    return { value, answer: await s.launch(value) };
  };
  const run = async (more: Partial<GlobalRequest>) => {
    const value: GlobalRequest = {
      ...{ requestId: crypto.randomUUID(), orchestrator: "paseo" },
      ...{ provider: "codex", profile: "auto" },
      ...{ instructions: "Look at it.", sourceId: f.root, ...more },
    };
    const prompt = globalPrompt(value);
    const body = { type: "start", ...value, prompt };
    return { value, prompt, answer: await s.post("action", body) };
  };
  const agent = async (id = "new-1", page = "snapshot") =>
    ((await s.get(page)).agents as Agent[]).find((a) => a.id === id);
  return { ...s, f, issues, hire, start, run, agent };
}

const titled = (title: string) => (f: Fixture) =>
  (f.state.tasks[0].title = title);

const rows: [
  string,
  string,
  Partial<LaunchRequest>,
  ((f: Fixture) => unknown)?,
][] = [
  ["a GitHub issue", "#137 · Second eyes", { taskId: issue }],
  [
    "an Asana task",
    "Add a dark theme… · Second eyes",
    { taskId: "42" },
    titled("Add a dark theme preference"),
  ],
  [
    "a task with a title that looks like an option",
    '--Fix the "big" 🦆 · Second eyes',
    { taskId: "42" },
    titled('--Fix the "big" 🦆'),
  ],
  [
    "a pull request without a task",
    "PR #7 · Second eyes",
    { taskId: undefined },
    (f) => (f.pr.taskIds = []),
  ],
  [
    "a pull request that links a task",
    "Task · Second eyes",
    { taskId: undefined },
  ],
  [
    "an issue without a bot",
    "#137 · Review the change",
    { taskId: issue, bot: undefined },
  ],
];

const option = (args: string[], name: string) => args[args.indexOf(name) + 1];

// What the workspaces were called before the agents had a name of their own.
const workspaceOf = ({ taskId }: LaunchRequest) =>
  (taskId === issue ? issue : taskId ? "Asana 42" : "PR #7") + " · reviewer";

for (const orchestrator of tools)
  for (const [what, name, more, prepare] of rows)
    test(`An agent on ${what} has its name in ${orchestrator}, in any worktree`, async (t) => {
      for (const isNew of [false, true]) {
        const f = fixture();
        prepare?.(f);
        const w = await world(t, f);
        const bot = await w.hire("Second eyes");
        const { value, answer } = await w.start({
          ...{ orchestrator, bot, ...more },
          ...(isNew && { worktreeId: undefined }),
        });
        assert.equal(answer.status, 200, answer.body.error);
        const { renames, writes } = f.state;
        const last = writes.at(-1)!;
        const branch = launchBranch(value.requestId);
        if (orchestrator === "paseo") {
          assert.equal(option(last, "--title"), name);
          assert.deepEqual(renames, []);
          assert.equal(writes.length, isNew ? 2 : 1);
          if (isNew) {
            assert.equal(option(writes[0], "--new-branch"), branch);
            assert.ok(!writes[0].includes("--title"));
          }
        } else {
          assert.deepEqual(renames, [
            ["chat", "rename", "--session=new-1", "--name=" + name],
          ]);
          assert.equal(writes.length, 1);
          if (isNew) {
            assert.equal(option(last, "--branch"), branch);
            assert.equal(option(last, "--name"), workspaceOf(value));
          } else assert.ok(!last.some((arg) => arg.includes(name)));
        }
        assert.ok(last.at(-1)!.startsWith(value.prompt + "\n"));
        if (isNew && orchestrator === "paseo") continue;
        const agent = await w.agent();
        assert.deepEqual([agent?.title, agent?.unnamed], [name, undefined]);
      }
    });

for (const orchestrator of tools)
  test(`A run from outside a project has its name in ${orchestrator}`, async (t) => {
    // A checkout of its own, for a run without a task.
    const f = orchestrator === "paseo" ? followed() : fixture();
    f.state.tasks[0].title = "Add a dark theme preference";
    const w = await world(t, f);
    const bot = await w.hire("Builder", "auto");
    const given = () =>
      orchestrator === "paseo"
        ? option(f.state.writes.at(-1)!, "--title")
        : f.state.renames.at(-1)!.at(-1)!.slice("--name=".length);
    const start = async (more: Partial<GlobalRequest>) => {
      const { answer, prompt } = await w.run({ orchestrator, ...more });
      assert.equal(answer.status, 200, answer.body.error);
      assert.equal(f.state.writes.at(-1)!.at(-1), prompt);
      if (orchestrator === "orca")
        assert.match(option(f.state.writes.at(-1)!, "--name"), /^global-/);
      return given();
    };
    assert.equal(await start({ taskId: issue, bot }), "#137 · Builder");
    assert.equal(
      await start({ taskId: "42" }),
      "Add a dark theme… · Write the code",
    );
    f.state.detailDown = true;
    assert.equal(await start({ taskId: "42", bot }), "Asana task · Builder");
    if (orchestrator === "paseo")
      assert.equal(await start({}), "Write the code");
  });

test("The agent of a task keeps its name when its bot gets another one", async (t) => {
  const w = await world(t);
  const bot = await w.hire("Second eyes");
  await w.start({ taskId: issue, bot });
  await w.hire("Critic", "reviewer", bot.id);
  assert.equal((await w.agent())?.title, "#137 · Second eyes");
  assert.deepEqual(w.f.state.renames, []);
});

test("An agent whose name Orca refuses is started once and linked, and the page can say so", async (t) => {
  const f = fixture();
  f.state.nameless.push("orca", "paseo");
  const w = await world(t, f);
  const { value, answer } = await w.start({ orchestrator: "orca" });
  const { agentId, status } = answer.body.assignment;
  assert.deepEqual([answer.status, status, agentId], [200, "started", "new-1"]);
  assert.equal((await w.launch(value)).status, 200);
  assert.deepEqual([f.state.writes.length, f.state.renames.length], [1, 1]);
  for (const page of ["snapshot", "projects/" + w.projectId]) {
    const agent = await w.agent("new-1", page);
    assert.deepEqual(
      [agent?.launchId, agent?.taskId, agent?.prNumber, agent?.unnamed],
      [value.requestId, "42", 7, true],
    );
  }
  // Paseo names it with the start, so nothing is left to refuse.
  f.orca.rows[1].agents = [];
  await w.start({});
  assert.equal((await w.agent("new-2"))?.unnamed, undefined);
  assert.equal(f.state.renames.length, 1);
});

test("An agent has its name once its tool shows it, whoever gave it", async (t) => {
  const f = fixture();
  f.state.nameless.push("orca");
  const w = await world(t, f);
  await w.start({ orchestrator: "orca", taskId: issue });
  const [agent] = f.orca.rows[1].agents as { conversationName: string }[];
  const shown = async (name: string) => {
    agent.conversationName = name;
    return (await w.agent())?.unnamed;
  };
  assert.equal(await shown("Review the diff"), true);
  assert.equal(await shown("#137 · Review the change"), undefined);
  // The owner can then choose another one.
  assert.equal(await shown("Mine"), undefined);
});

test("The page of another project says it too, with the pull request of the launch", async (t) => {
  const f = fixture();
  f.state.nameless.push("orca");
  const w = await world(t, f);
  await w.start({ orchestrator: "orca", taskId: issue });
  const agent = await w.agent("new-1", "projects/" + w.projectId);
  assert.deepEqual([agent?.launchId, agent?.unnamed], [undefined, true]);
});

for (const orchestrator of tools)
  for (const outside of [false, true])
    test(`A lost answer of ${orchestrator} ${outside ? "to a run from outside a project" : "in a project"} leaves an agent that is found later, ${orchestrator === "orca" ? "without a name" : "with its name"}`, async (t) => {
      const w = await world(t);
      const { f } = w;
      Object.assign(f.state, { lists: false, fails: true });
      const { value, answer } = outside
        ? await w.run({ orchestrator, taskId: issue })
        : await w.start({ orchestrator });
      assert.equal(answer.status, outside ? 502 : 200);
      const path = outside ? join(dirname(f.tree), "created") : f.tree;
      if (orchestrator === "paseo") {
        f.paseo.workspaces.push({
          ...{ workspaceId: "created", name: "New", project: "App", cwd: path },
        });
        f.paseo.agents.push(
          f.paseoAgent("late", {
            name: option(f.state.writes.at(-1)!, "--title"),
            workspaceId: outside ? "created" : "tree",
            ...{ cwd: path, labels: { ducky: value.requestId } },
          }),
        );
      } else {
        const agents = [f.orcaAgent("late")];
        mkdirSync(path, { recursive: true });
        if (outside)
          f.orca.rows.push({
            ...f.orca.rows[1],
            ...{ path, agents },
            ...{ branch: "refs/heads/ducky/global-" + value.requestId },
          });
        else f.orca.rows[1].agents = agents;
      }
      for (let i = 0; i < 2; i++) {
        const agent = await w.agent("late");
        assert.deepEqual(
          [agent?.taskId, agent?.unnamed],
          [value.taskId, orchestrator === "orca" ? true : undefined],
        );
      }
      assert.deepEqual(f.state.renames, []);
    });

test("A run without a task can also say that it has no name", async (t) => {
  const f = followed();
  f.state.nameless.push("orca");
  const w = await world(t, f);
  const { answer } = await w.run({ orchestrator: "orca" });
  assert.equal(answer.status, 200, answer.body.error);
  assert.equal((await w.agent())?.unnamed, true);
});

const pull = (f: Fixture, number: number) => ({
  ...f.pr,
  ...{ number, branch: "other", taskIds: [] },
  url: "https://github.com/example/app/pull/" + number,
});

for (const lost of [false, true])
  test(`The number in the title of a task is not the pull request of its agent${lost ? ", also after a lost answer" : ""}`, async (t) => {
    const f = followed();
    f.state.otherPRs.push(pull(f, 12));
    f.state.tasks[0].title = "Fix PR #12";
    f.state.fails = lost;
    const s = await serve(t, f);
    const [{ id }] = link(f.state.dbPath, [
      withServices({
        ...{ name: "Other", repository: "example/app", sourceId: f.root },
        ...{ workspaceId: f.root, workspaceName: "Base" },
        tasks: { tracker: "asana", kind: "project", id: "8" },
      }),
    ]);
    // An agent that Ducky did not start keeps the one of its title.
    f.paseo.agents.push(f.paseoAgent("mine", { name: "Look at PR #12" }));
    await s.launch(await s.request({ projectId: id }));
    // The first page is the one of a project that did not start it.
    for (const page of [
      "projects/" + s.projectId,
      "projects/" + id,
      "snapshot",
    ]) {
      const { agents }: { agents: Agent[] } = await s.get(page);
      const found = agents.find((a) => a.id === "new-1");
      assert.equal(found?.title, "Fix PR #12 · Review the change");
      assert.equal(found.prNumber, 7, page);
      const mine = agents.find((a) => a.id === "mine");
      if (mine) assert.equal(mine.prNumber, 12, page);
    }
  });

for (const lost of [false, true])
  test(`The number in the title of a task links no pull request to a run from outside a project${lost ? ", also after a lost answer" : ""}`, async (t) => {
    const f = followed();
    f.state.otherPRs.push(pull(f, 12));
    f.state.tasks[0].title = "Fix PR #12";
    f.state.fails = lost;
    const s = await world(t, f);
    const cwd = join(dirname(f.tree), "created");
    memory.addWorktree(f.root, cwd, { create: "created" });
    f.paseo.workspaces.push({
      ...{ workspaceId: "created", name: "Created", project: "App", cwd },
    });
    await s.run({ taskId: "42" });
    // The workspace was the first command.
    const agent = await s.agent("new-2");
    assert.equal(agent?.title, "Fix PR #12 · Write the code");
    assert.deepEqual(
      [agent.taskId, agent.prNumber, agent.prVia],
      ["42", undefined, undefined],
    );
  });

test("An agent on a pull request without a task is on it in every project of its checkout", async (t) => {
  const f = fixture();
  f.pr.number = 12;
  f.pr.taskIds = [];
  const s = await serve(t, f);
  const [{ id }] = link(f.state.dbPath, [
    withServices({
      ...{ name: "Issues", repository: "example/app", sourceId: f.root },
      ...{ workspaceId: f.root, workspaceName: "Base" },
      tasks: { tracker: "github" },
    }),
  ]);
  const request = { projectId: id, taskId: undefined, prNumber: 12 };
  await s.launch(await s.request(request));
  // The branch says nothing any more.
  f.pr.branch = "renamed";
  for (const page of [s.projectId, id]) {
    const { agents } = await s.project(page);
    const found = agents.find((a) => a.id === "new-1");
    assert.equal(found?.title, "PR #12 · Review the change");
    assert.equal(found.prNumber, 12);
  }
});
