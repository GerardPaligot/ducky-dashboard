import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { memory } from "../repositories.fixture.ts";
import { createPaseo, paseo } from "./paseo.ts";
import { describeAgents, discover } from "./index.ts";
import { queue } from "../../browser/lib/work.ts";

const root = "/ducky-test/project";
async function listed(daemon: unknown, rows: unknown) {
  const tool = createPaseo(async (args) => {
    if (args[0] === "project")
      return [{ projectId: "p", name: "P", path: root, kind: "git" }];
    if (args[0] === "workspace")
      return [
        { workspaceId: "ws", name: "Work", project: "P", cwd: "/tmp/test" },
      ];
    return args[0] === "daemon" ? daemon : rows;
  });
  return describeAgents(
    await discover(memory.git, [tool], () => new Set([root, "remote:" + root])),
  );
}

test("Paseo confirms the new name of an agent, or the change fails", async () => {
  const asked: string[][] = [];
  let answer: unknown;
  const { rename } = createPaseo(async (args) => {
    asked.push(args);
    return answer;
  });
  const name = '- The "big" 🦆';
  answer = { agentId: "one", name, labels: "-" };
  await rename("one", name);
  assert.deepEqual(asked, [
    ["agent", "update", "--json", "--name=" + name, "--", "one"],
  ]);
  for (answer of [
    {},
    { agentId: "one", name: "Old" },
    { agentId: "two", name },
  ])
    await assert.rejects(rename("one", name));
});

test("A workspace is ambiguous when two projects have its project's name", async () => {
  const { ambiguous, workspaces } = await discover(
    memory.git,
    [
      createPaseo(async ([command]) =>
        command === "project"
          ? ["app", "other"].map((folder) => ({
              projectId: folder,
              name: "app",
              path: "/ducky-test/" + folder,
              kind: "git",
            }))
          : command === "workspace"
            ? [
                {
                  workspaceId: "ws",
                  name: "Main",
                  project: "app",
                  cwd: "/ducky-test/app",
                },
              ]
            : [],
      ),
    ],
    () => new Set(),
  );
  assert.deepEqual([...ambiguous], ["/ducky-test/app"]);
  assert.equal(workspaces.size, 0);
});

test("Only a finished, unread turn needs attention and reading it in Paseo clears the next snapshot", async (t) => {
  const home = folder("paseo");
  const host = process.env.PASEO_HOST;
  t.after(() => {
    if (host === undefined) delete process.env.PASEO_HOST;
    else process.env.PASEO_HOST = host;
  });
  delete process.env.PASEO_HOST;
  const agents = join(home, "agents", "tmp-test");
  mkdirSync(agents, { recursive: true });
  const rows = [
    "closed",
    "idle",
    "running",
    "closed",
    "error",
    "closed",
    "idle",
    "closed",
  ].map((status, i) => ({
    id: "a" + i,
    name: "test",
    cwd: "/tmp/test",
    status,
    workspaceId: "ws",
    provider: "codex",
    updatedAt: "",
    waitingOn: i === 3 ? 1 : 0,
  }));
  function record(
    index: number,
    requiresAttention: boolean,
    attentionReason = "finished",
  ) {
    writeFileSync(
      join(agents, rows[index].id + ".json"),
      JSON.stringify({
        ...rows[index],
        requiresAttention,
        attentionReason,
        config: "private",
      }),
    );
  }
  for (const i of [0, 1, 2, 3, 4]) record(i, true);
  record(5, false);
  record(6, true, "permission");
  const read = () => listed({ serverId: "local", home }, rows);
  const results = await read();
  assert.deepEqual(
    results.filter((a) => a.unread).map((a) => a.id),
    ["a0", "a1"],
  );
  assert.deepEqual(
    results.map((a) => a.status),
    ["done", "done", "running", "running", "failed", "done", "waiting", "done"],
  );
  assert.ok(!JSON.stringify(results).includes("private"));
  record(0, false);
  assert.ok(!(await read())[0].unread);
  process.env.PASEO_HOST = "remote";
  assert.ok(!(await read()).some((a) => a.unread));
});

test("Dashboard CLI commands keep daemon selection without inheriting the caller chat", async (t) => {
  const bin = folder("cli");
  const env = process.env;
  t.after(() => {
    process.env = env;
  });
  process.env = {
    ...env,
    PATH: bin + ":" + env.PATH,
    PASEO_AGENT_ID: "chat",
    PASEO_AGENT_CWD: "/chat",
    PASEO_WORKSPACE_ID: "caller",
    PASEO_HOME: "/daemon",
    PASEO_HOST: "host",
  };
  writeFileSync(
    join(bin, "paseo"),
    `#!/usr/bin/env node
const {PASEO_AGENT_ID,PASEO_AGENT_CWD,PASEO_WORKSPACE_ID,PASEO_HOME,PASEO_HOST}=process.env
console.log(JSON.stringify({PASEO_AGENT_ID,PASEO_AGENT_CWD,PASEO_WORKSPACE_ID,PASEO_HOME,PASEO_HOST}))
`,
    { mode: 0o755 },
  );
  const result = await paseo([
    "run",
    "--json",
    "--no-wait",
    "--workspace",
    "target",
    "test",
  ]);
  assert.deepEqual(result, { PASEO_HOME: "/daemon", PASEO_HOST: "host" });
  assert.equal(process.env.PASEO_AGENT_ID, "chat");
});

test("A just-launched agent that Paseo reports as initializing counts as running", async () => {
  const rows = ["initializing", "idle"].map((status, i) => ({
    id: "a" + i,
    name: status,
    cwd: "/tmp/x" + i,
    status,
    workspaceId: "ws",
    provider: "claude",
    updatedAt: "",
  }));
  const out = await listed({ serverId: "local" }, rows);
  assert.deepEqual(
    out.map((a) => a.status),
    ["running", "idle"],
  );
});

test("Paseo says which agent keeps a folder busy, also outside its workspace", async () => {
  const row = (id: string, status: string) => ({
    ...{ id, name: "test", cwd: "/tmp/elsewhere", status },
    ...{ workspaceId: "ws", provider: "codex", updatedAt: "" },
  });
  const tool = createPaseo(async (args) => {
    if (args[0] === "project")
      return [{ projectId: "p", name: "P", path: root, kind: "git" }];
    if (args[0] === "workspace")
      return [
        { workspaceId: "ws", name: "Work", project: "P", cwd: "/tmp/test" },
      ];
    return args[0] === "daemon"
      ? { serverId: "local" }
      : [row("works", "running"), row("rests", "idle")];
  });
  const found = await tool.inventory();
  assert.deepEqual(found?.busy, [
    { path: "/tmp/elsewhere", agentId: "works" },
    { path: "/tmp/test", agentId: "works" },
  ]);
});

test("Reading a failure in Paseo does not hide that the agent needs an answer", async () => {
  const home = folder("paseo");
  const agents = join(home, "agents", "tmp-test");
  mkdirSync(agents, { recursive: true });
  const row = {
    id: "a",
    name: "test",
    cwd: "/tmp/test",
    status: "error",
    workspaceId: "ws",
    provider: "codex",
    updatedAt: "",
  };
  const read = async () => {
    const list = await listed({ serverId: "local", home }, [row]);
    return {
      status: list[0].status,
      queued: queue({
        agents: list,
        prs: [],
        tasks: [],
        issues: [],
        errors: {},
      }).length,
    };
  };
  const host = process.env.PASEO_HOST;
  delete process.env.PASEO_HOST;
  try {
    assert.deepEqual(await read(), { status: "failed", queued: 1 });
    for (const requiresAttention of [true, false]) {
      writeFileSync(
        join(agents, "a.json"),
        JSON.stringify({
          id: "a",
          requiresAttention,
          attentionReason: requiresAttention ? "error" : null,
        }),
      );
      assert.deepEqual(await read(), { status: "failed", queued: 1 });
    }
  } finally {
    if (host !== undefined) process.env.PASEO_HOST = host;
  }
});

test("Launches tagged before the rename keep their launch id", async () => {
  const launched = (id: string, labels: object) => ({
    id,
    name: "test",
    cwd: "/tmp/test",
    status: "closed",
    workspaceId: "ws",
    provider: "codex",
    updatedAt: "",
    labels,
  });
  const found = await listed({ serverId: "local" }, [
    launched("new", { ducky: "one" }),
    launched("old", { factory: "two" }),
  ]);
  assert.deepEqual(
    found.map((agent) => agent.launchId),
    ["one", "two"],
  );
});

test("Paseo lists and archives its own worktrees on this Mac", async (t) => {
  const host = process.env.PASEO_HOST;
  t.after(() => {
    if (host === undefined) delete process.env.PASEO_HOST;
    else process.env.PASEO_HOST = host;
  });
  delete process.env.PASEO_HOST;
  const calls: string[][] = [];
  const tool = createPaseo(async (args) => {
    calls.push(args);
    return args[1] === "ls"
      ? [
          { name: "One", branch: "one", cwd: "~/ducky-test/one", agent: null },
          { name: "Two", branch: "two", cwd: "/ducky-test/two", agent: "a" },
        ]
      : {};
  });
  assert.deepEqual(await tool.worktrees(root), [
    join(homedir(), "ducky-test/one"),
    "/ducky-test/two",
  ]);
  await tool.removeWorktree("/ducky-test/two");
  assert.deepEqual(calls, [
    ["worktree", "ls", "--cwd", root, "--json"],
    ["worktree", "archive", "/ducky-test/two", "--json"],
  ]);
  process.env.PASEO_HOST = "remote";
  assert.deepEqual(await tool.worktrees(root), []);
  assert.equal(calls.length, 2);
  delete process.env.PASEO_HOST;
  const failing = (error: Error) =>
    createPaseo(() => Promise.reject(error)).worktrees(root);
  assert.deepEqual(
    await failing(Object.assign(Error(), { code: "ENOENT" })),
    [],
  );
  await assert.rejects(failing(Error("down")));
});
