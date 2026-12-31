import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import { diskHere } from "../../server/computers/disk.ts";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { paseoProviders } from "../../server/fixture.ts";
import { memory } from "../../server/repositories.fixture.ts";
import { createPaseo, paseo } from "./server.ts";
import { describeAgents, discover } from "../../server/orchestrators/index.ts";
import { queue } from "../../shared/state/work.ts";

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
    await discover(
      { disk: diskHere, git: memory.git },
      [tool],
      () => new Set([root, "remote:" + root]),
    ),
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
    { disk: diskHere, git: memory.git },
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

test("Paseo says which agent only another one in its folder keeps from a message", async () => {
  const root = realpathSync(folder("crowded"));
  memory.init(root, "git@github.com:example/app.git");
  const row = (id: string, status: string) => ({
    ...{
      id,
      name: id,
      cwd: root,
      status,
      workspaceId: "ws",
      provider: "codex",
    },
    updatedAt: "2026-01-01T00:00:00Z",
  });
  const crowded = async (...rows: ReturnType<typeof row>[]) => {
    const tool = createPaseo(async (args) =>
      args[0] === "project"
        ? [{ projectId: "p", name: "P", path: root, kind: "git" }]
        : args[0] === "workspace"
          ? [{ workspaceId: "ws", name: "W", project: "P", cwd: root }]
          : args[0] === "daemon"
            ? {}
            : rows,
    );
    const { agents } = await discover(
      { disk: diskHere, git: memory.git },
      [tool],
      () => new Set([root]),
    );
    return agents.map((a) => [a.id, a.reusable, a.crowded]);
  };
  // One that failed takes a message too.
  for (const status of ["idle", "error"])
    assert.deepEqual(await crowded(row("author", status)), [
      ["author", true, undefined],
    ]);
  assert.deepEqual(
    await crowded(row("author", "idle"), row("reader", "running")),
    [
      ["author", false, true],
      // It cannot get one for another reason.
      ["reader", false, undefined],
    ],
  );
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

// What `permit ls` and the log of the tools say while an agent waits.
const waitsFor = (names: string[], calls: unknown[] = []) => {
  const asked: string[][] = [];
  const tool = createPaseo(async (args) => {
    asked.push(args);
    return args[0] === "permit"
      ? names.map((name, i) => ({
          ...{ id: "ask-" + i, agentId: "one", agentShortId: "one" },
          ...{ name, description: "-" },
        }))
      : { items: calls };
  });
  return { asked, asking: () => tool.asking!("one") };
};

const asksUser = (questions: unknown[], more: object = {}) => ({
  ...{ type: "tool_call", callId: "c", name: "AskUserQuestion" },
  ...{ status: "running", detail: { type: "unknown", input: { questions } } },
  ...more,
});

test("Paseo says what an agent asks inside its turn, with the choices", async () => {
  const colour = {
    question: "Which colour?",
    options: [{ label: "Red", description: "As now" }, { label: "Blue" }],
  };
  const calls = [
    // An earlier one, and another tool.
    asksUser([{ question: "Which name?" }], { status: "completed" }),
    { type: "tool_call", name: "Bash", status: "running", detail: {} },
    asksUser([colour, { question: "Which size?" }]),
  ];
  const { asked, asking } = waitsFor(["AskUserQuestion"], calls);
  assert.deepEqual(await asking(), {
    ...{ id: "ask-0", questions: ["Which colour?", "Which size?"] },
    text: "1. Which colour?\n- Red: As now\n- Blue\n\n2. Which size?",
  });
  assert.deepEqual(asked, [
    ["permit", "ls", "--json"],
    ["logs", "one", "--filter", "tools", "--json"],
  ]);
});

test("Paseo never takes a permission for a question, nor one that it cannot answer", async () => {
  const one = [asksUser([{ question: "Which?" }])];
  assert.equal(await waitsFor(["Bash"], one).asking(), undefined);
  const both = waitsFor(["AskUserQuestion", "Bash"], one);
  assert.equal(await both.asking(), undefined);
  for (const [names, calls] of [
    [["request_user_input"], one],
    [["AskUserQuestion", "AskUserQuestion"], one],
    [["AskUserQuestion"], []],
    [["AskUserQuestion"], [...one, ...one]],
    // One answer would go to both.
    [
      ["AskUserQuestion"],
      [asksUser([{ question: "Which?" }, { question: "Which?" }])],
    ],
  ] as const)
    assert.equal(
      await waitsFor([...names], [...calls]).asking(),
      "unreadable",
      JSON.stringify([names, calls]),
    );
  await assert.rejects(waitsFor([]).asking());
});

test("Paseo confirms the answer to a question, or it fails", async () => {
  const asked: string[][] = [];
  let answer: unknown;
  const { reply } = createPaseo(async (args) => {
    asked.push(args);
    return answer;
  });
  const done = { requestId: "ask-0", agentId: "one", result: "allowed" };
  answer = [done];
  const answers = { "Which?": "> Red" };
  await reply!("one", "ask-0", answers);
  const input = JSON.stringify({ answers });
  assert.deepEqual(asked, [
    ["permit", "allow", "one", "ask-0", "--json", "--input", input],
  ]);
  for (answer of [[], [{ ...done, requestId: "ask-1" }], { error: "gone" }])
    await assert.rejects(reply!("one", "ask-0", answers));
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

// Paseo with these providers, by the organization of each one. Without one, it cannot say.
function withUsage(
  logins: Record<string, { base?: string; organization?: string | Error }>,
  reports: unknown,
) {
  const asked: string[] = [];
  const state = { reports };
  const { accounts, quotas } = createPaseo(async (args) => {
    asked.push(args.filter((arg) => arg !== "--json").join(" "));
    if (args[0] === "usage") return state.reports;
    if (args[1] === "ls")
      return Object.keys(logins).map((provider) => ({
        ...{ provider, label: provider, status: "available" },
        enabled: "Enabled",
      }));
    const id = args[2];
    const { base = "Claude Code", organization } = logins[id];
    if (organization instanceof Error) throw organization;
    const auth = { loggedIn: true, email: "me@example.com" };
    return {
      provider: id,
      diagnostic:
        base +
        "\n  Auth: " +
        JSON.stringify({ ...auth, orgId: organization }, null, 2),
    };
  });
  return { accounts, asked, state, quotas: quotas! };
}

const usage = (id: string, windows: object[] = [{}], more: object = {}) => ({
  ...{ id, sourceId: id.split(":")[0], account: { label: "me@example.com" } },
  ...{ fetchedAt: "2026-05-01T12:00:00.000Z", ...more },
  report: {
    status: "available",
    windows: windows.map((w) => ({
      ...{ id: "five_hour", usedPct: 18 },
      ...{ resetsAt: "2026-05-01T14:00:00+02:00", ...w },
    })),
  },
});

const accountsOf = async ({ quotas }: ReturnType<typeof withUsage>) =>
  (await quotas()).map((q) => [q.provider, q.account, q.windows[0].used]);

test("Paseo gives the number of an account by its organization, only with one match", async () => {
  const first = usage("claude:me.org-a");
  const second = usage("claude:me.org-b", [{ usedPct: 91 }]);
  const logins = {
    claude: { organization: "org-a" },
    "claude-personal": { organization: "org-b" },
  };
  assert.deepEqual(await accountsOf(withUsage(logins, [first, second])), [
    ["claude", "claude", 18],
    ["claude", "claude-personal", 91],
  ]);
  for (const [organization, reports] of [
    ["org-c", [first, second]],
    [undefined, [first]],
    [Error("private"), [first]],
    ["org-a", [first, usage("claude:other.org-a")]],
    ["org-a", []],
  ] as const)
    assert.deepEqual(
      await accountsOf(withUsage({ claude: { organization } }, reports)),
      [],
    );
});

test("Paseo gives the number of Codex only when there is one login", async () => {
  const codex = { base: "Codex" };
  const report = usage("codex:me", [
    { id: "individual_limit", usedPct: 99, resetsAt: null },
  ]);
  assert.deepEqual(await accountsOf(withUsage({ codex }, [report])), [
    ["codex", "codex", 99],
  ]);
  for (const [logins, reports] of [
    [{ codex }, [report, usage("codex:other")]],
    [{ codex, "codex-work": codex }, [report]],
    [{ "codex-work": codex }, [report]],
    [{ codex, other: { organization: Error("private") } }, [report]],
  ] as const)
    assert.deepEqual(await accountsOf(withUsage(logins, reports)), []);
});

test("Paseo's windows of some models are groups, and the time is that of the numbers", async () => {
  const report = usage(
    "claude:me.org-a",
    [
      {},
      { id: "weekly", resetsAt: null },
      { id: "extra_usage_monthly", usedPct: 99.9 },
      { id: "weekly_model_fable", label: "Weekly · Fable", usedPct: 100 },
      { id: "limit:x:weekly", label: "Small · fast · Weekly", usedPct: 90 },
      { id: "limit:x:five_hour", label: "Small · fast · 5h", usedPct: 80 },
      { id: "limit:y:weekly", usedPct: 70 },
      // Of a surface.
      { id: "weekly_surface_web", label: "Weekly · Web", usedPct: 100 },
      { id: "five_hour", usedPct: null },
    ],
    { successfulAt: "2026-05-01T11:00:00.000Z" },
  );
  const logins = { claude: { organization: "org-a" } };
  const resetsAt = "2026-05-01T12:00:00.000Z";
  assert.deepEqual(await withUsage(logins, [report]).quotas(), [
    {
      ...{ provider: "claude", account: "claude" },
      at: "2026-05-01T11:00:00.000Z",
      windows: [
        { kind: "session", used: 18, resetsAt },
        { kind: "week", used: 18, resetsAt: undefined },
        { kind: "month", used: 99.9, resetsAt },
      ],
      groups: [
        { name: "Fable", windows: [{ kind: "week", used: 100, resetsAt }] },
        {
          name: "Small · fast",
          windows: [
            { kind: "week", used: 90, resetsAt },
            { kind: "session", used: 80, resetsAt },
          ],
        },
        { name: "y", windows: [{ kind: "week", used: 70, resetsAt }] },
      ],
    },
  ]);
  const codex = usage("codex:me", [
    { id: "limit:small:weekly", label: "Small · Weekly", usedPct: 3 },
  ]);
  const [only] = await withUsage({ codex: { base: "Codex" } }, [
    codex,
  ]).quotas();
  assert.deepEqual(only.windows, []);
  assert.deepEqual(
    only.groups?.map((g) => g.name),
    ["Small"],
  );
});

test("An unknown shape of the usage in Paseo is a failure, except for another provider", async () => {
  const logins = { claude: { organization: "org-a" } };
  const known = usage("claude:me.org-a");
  const other = { sourceId: "kimi", report: 3 };
  assert.equal((await withUsage(logins, [other, known]).quotas()).length, 1);
  for (const reports of [
    {},
    [{ ...known, report: 3 }],
    [usage("claude:me.org-a", [{ usedPct: "18%" }])],
    [usage("claude:me.org-a", [{ resetsAt: "soon" }])],
  ])
    await assert.rejects(withUsage(logins, reports).quotas());
});

test("A report of Paseo with a time that is no date says nothing about the others", async () => {
  const logins = { codex: { base: "Codex" }, sample: { base: "sample" } };
  const known = usage("codex:me");
  for (const wrong of [
    usage("sample:me", [{ resetsAt: "in 3 days" }]),
    usage("sample:me", [{}], { fetchedAt: "just now" }),
    usage("sample:me", [{}], { successfulAt: "just now" }),
  ])
    assert.deepEqual(await accountsOf(withUsage(logins, [wrong, known])), [
      ["codex", "codex", 18],
    ]);
});

test("Paseo is not asked again about the providers of other tools", async () => {
  const logins = {
    claude: { organization: "org-a" },
    one: { base: "one" },
    two: { base: "two" },
  };
  const p = withUsage(logins, [usage("claude:me.org-a")]);
  const count = () => p.asked.filter((a) => a.includes("diagnostic")).length;
  await p.quotas();
  assert.equal(count(), 3);
  p.state.reports = [usage("claude:me.org-a"), usage("claude:me.org-b")];
  assert.equal((await p.quotas()).length, 1);
  assert.equal(count(), 4);
});

test("Paseo is asked who is signed in only when its accounts change, and by each launch", async () => {
  const logins = {
    claude: { organization: "org-a" },
    codex: { base: "Codex" },
    other: { organization: Error("private") as Error | string },
  };
  const p = withUsage(logins, [usage("claude:me.org-a")]);
  const count = () => p.asked.filter((a) => a.includes("diagnostic")).length;
  await p.quotas();
  await p.quotas();
  assert.equal(count(), 2);
  p.state.reports = [usage("claude:me.org-a"), usage("claude:me.org-b")];
  await p.quotas();
  assert.equal(count(), 4);
  // The owner signed in somewhere else.
  logins.claude.organization = "org-b";
  logins.other.organization = "org-a";
  await p.accounts("claude");
  assert.deepEqual(
    (await p.quotas()).map((q) => q.account),
    ["claude", "other"],
  );
});

test("The commands for Claude and Codex are those of before", async () => {
  for (const [provider, account, model, effort] of [
    ["claude", "claude-personal", "claude-opus-5-5[1m]", "high"],
    ["codex", "codex", "gpt-5.6-sol", "xhigh"],
  ] as const) {
    const asked: string[][] = [];
    const tool = createPaseo(async (args) => {
      asked.push(args);
      if (args[0] === "provider")
        return args[1] === "models" ? [] : paseoProviders(args);
      if (args[0] === "workspace")
        return {
          ...{ workspaceId: "ws", project: "P", isolation: "worktree" },
          ...{ background: false, name: "one", cwd: "/ducky-test/one" },
        };
      return { agentId: "agent", status: "sent" };
    });
    const commands = async (act: () => Promise<unknown>) => {
      asked.length = 0;
      await act();
      return asked;
    };
    const input = {
      ...{ requestId: "one", provider, account, name: "Name" },
      prompt: "$workbench:build Do it.",
    };
    const launched = (...options: string[]) => [
      ...["run", "--json", "--no-wait", "--provider", account, ...options],
      ...["--workspace", "ws", "--label", "ducky=one", "--title", "Name"],
      ...["--", "$workbench:build Do it."],
    ];
    assert.deepEqual(
      await commands(() =>
        tool.launch(
          { root, handle: "p", name: "P" },
          ...(["origin/main", "ducky/one"] as const),
          { ...input, model, reasoning: effort },
        ),
      ),
      [
        [
          ...["workspace", "create", "--json", "--isolation", "worktree"],
          ...["--mode", "branch-off", "--base", "origin/main"],
          ...["--new-branch", "ducky/one", "--project", "p", "--path", root],
          "--no-background",
        ],
        launched("--model", model, "--thinking", effort),
      ],
    );
    assert.deepEqual(
      await commands(() => tool.launchIn("ws", input, async () => {})),
      [launched()],
    );
    const agent = {
      ...{ id: "agent", title: "Agent", provider, account, canStop: true },
      ...{ orchestrator: "paseo", canOpen: false, updatedAt: "2026-01-01" },
      status: "idle" as const,
    };
    assert.deepEqual(
      await commands(() => tool.send(agent, "Go on.", async () => {})),
      [
        [
          ...["send", "--json", "--no-wait", "--behavior", "queue"],
          ...["--", "agent", "Go on."],
        ],
      ],
    );
    const others = provider === "claude" ? ["claude"] : ["codex"];
    assert.deepEqual(await commands(() => tool.accounts(provider)), [
      ["provider", "ls", "--json"],
      ...[...others, "claude-personal", "opencode-local"].map((id) => [
        ...["provider", "diagnostic", id, "--json"],
      ]),
    ]);
    assert.deepEqual(await commands(() => tool.models(provider, account)), [
      ["provider", "models", account, "--json"],
    ]);
  }
});
