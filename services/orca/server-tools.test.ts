import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerOf } from "../../server/account-owner.ts";
import { type LaunchInput } from "../../server/orchestrators/index.ts";
import {
  OpenedTerminal,
  WithoutChat,
} from "../../server/orchestrators/tools.ts";
import { NotStarted } from "../../server/refusal.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { fixture } from "./server.fixture.ts";
import { createOrca } from "./server.ts";

// Everything that Ducky asks Orca, in order.
function asking(f = fixture()) {
  const asked: string[][] = [];
  const orca = createOrca(async (args) => {
    asked.push(args);
    if (args[0] === "agent" && args[1] === "launch")
      return {
        worktreeId: "repo-1::/work",
        outcome: { kind: "structured", sessionId: "launched" },
      };
    return f.state.run(args);
  });
  return { asked, f, orca };
}

const input = (more: Partial<LaunchInput>): LaunchInput => ({
  ...{ requestId: "one", provider: "codex", account: "system" },
  ...{ name: "Name", prompt: "$workbench:build Do it.", ...more },
});

const agentOn = (provider: string): Agent => ({
  ...{ id: "agent", title: "Agent", provider, account: "system" },
  ...{ orchestrator: "orca", canStop: false, canOpen: true },
  ...{ updatedAt: "2026-01-01", status: "done" },
});

test("The commands for Claude and Codex are those of before", async () => {
  for (const [provider, model, effort] of [
    ["claude", "claude-opus-5-5[1m]", "high"],
    ["codex", "gpt-5.6-sol", "xhigh"],
  ] as const) {
    const { asked, orca } = asking();
    const [source] = (await orca.inventory())!.projects;
    const list = ["account", "list", "--agent", provider];
    const commands = async (act: () => Promise<unknown>) => {
      asked.length = 0;
      await act();
      return asked;
    };
    const chosen = input({ provider, model, reasoning: effort });
    assert.deepEqual(
      await commands(() =>
        orca.launch(source, "origin/main", "ducky/one", chosen),
      ),
      [
        list,
        [
          ...["worktree", "create", "--repo", "id:repo-1", "--name", "one"],
          ...["--branch", "ducky/one", "--base-branch", "origin/main"],
          ...["--no-parent", "--agent", provider, "--surface", "chat"],
          ...["--model", model, "--effort", effort],
          ...["--prompt", "$workbench:build Do it."],
        ],
        list,
      ],
    );
    assert.deepEqual(
      await commands(() =>
        orca.launchIn("/work", input({ provider }), async () => {}),
      ),
      [
        list,
        [
          ...["agent", "launch", "--agent", provider],
          ...["--worktree", "path:/work", "--surface", "chat"],
          ...["--prompt", "$workbench:build Do it."],
        ],
        list,
      ],
    );
    assert.deepEqual(
      await commands(() =>
        orca.send(agentOn(provider), "Go on.", async () => {}),
      ),
      [list, ["agent", "send", "orca_session_id:agent", "Go on."], list],
    );
    assert.deepEqual(await commands(() => orca.accounts(provider)), [list]);
    assert.deepEqual(await commands(() => orca.models(provider, "system")), [
      ["agent", "models", "--agent", provider],
    ]);
  }
});

test("Orca names the account of each number, and its own sign-in is the system one", async () => {
  const at = 1_800_000_000_000;
  const iso = (time: number) => new Date(time).toISOString();
  const used = (usedPercent: number, resetsAt: number | null = at) => ({
    ...{ usedPercent, resetsAt, windowMinutes: 300, resetDescription: "" },
  });
  const reading = (
    provider: string,
    accountId: string | null,
    more: object,
  ) => ({
    ...{ provider, session: null, weekly: null, updatedAt: at, status: "ok" },
    ...{ usageMetadata: { readingAccount: { accountId } }, ...more },
  });
  let answer: unknown;
  const asked: string[][] = [];
  const { quotas } = createOrca(async (args) => {
    asked.push(args);
    if (answer instanceof Error) throw answer;
    return answer;
  });
  answer = {
    claude: { accounts: [{ id: "one", email: "me@example.com" }] },
    rateLimits: {
      claude: reading("claude", "one", {
        ...{ session: used(22), weekly: used(8, at + 1) },
        fableWeekly: used(100),
      }),
      codex: reading("codex", null, { monthly: used(99, null) }),
      other: { provider: "other", session: "another shape" },
      inactiveClaudeAccounts: [
        {
          accountId: "claude-system-default",
          rateLimits: reading("claude", null, { monthly: used(100, null) }),
        },
      ],
    },
  };
  assert.deepEqual(await quotas!(), [
    {
      ...{ provider: "claude", account: "one", at: iso(at) },
      windows: [
        { kind: "session", used: 22, resetsAt: iso(at) },
        { kind: "week", used: 8, resetsAt: iso(at + 1) },
      ],
      // The limit of one model is not one of the account.
      groups: [
        {
          name: "Fable",
          windows: [{ kind: "week", used: 100, resetsAt: iso(at) }],
        },
      ],
    },
    {
      ...{ provider: "codex", account: "system", at: iso(at) },
      windows: [{ kind: "month", used: 99, resetsAt: undefined }],
    },
    {
      ...{ provider: "claude", account: "system", at: iso(at) },
      windows: [{ kind: "month", used: 100, resetsAt: undefined }],
    },
  ]);
  assert.deepEqual(asked, [["account", "list"]]);
  // Nobody says whose number it is, or there is none.
  answer = {
    rateLimits: {
      claude: {
        ...reading("claude", "one", { session: used(9) }),
        usageMetadata: {},
      },
      codex: reading("codex", null, {}),
    },
  };
  assert.deepEqual(await quotas!(), []);
  for (answer of [
    {},
    {
      rateLimits: {
        claude: reading("claude", "one", { session: { percent: 3 } }),
      },
    },
    { rateLimits: { claude: { provider: "claude", session: used(9) } } },
    Error("private"),
  ])
    await assert.rejects(quotas!());
  answer = Object.assign(Error(), { code: "ENOENT" });
  assert.deepEqual(await quotas!(), []);
});

test("Orca's limits of groups of models are given once, and each account once", async () => {
  const at = 1_800_000_000_000;
  const resetsAt = new Date(at).toISOString();
  const used = (usedPercent: number, windowMinutes: number) => ({
    ...{ usedPercent, resetsAt: at, windowMinutes },
  });
  const of = (accountId: string, more: object) => ({
    ...{ provider: "sample", updatedAt: at },
    ...{ usageMetadata: { readingAccount: { accountId } }, ...more },
  });
  const first = of("one", {
    // Orca copies the ones of a group here.
    ...{ session: used(80, 300), weekly: used(40, 10_080) },
    monthly: used(5, 43_200),
    buckets: [
      { group: "Small models", ...used(80, 300) },
      { group: "Small models", ...used(40, 10_080) },
      { group: "Large models", ...used(7, 10_080) },
      { group: "Large models", ...used(99, 60) },
    ],
  });
  const { quotas } = createOrca(async () => ({
    rateLimits: {
      sample: first,
      quiet: { provider: "quiet", updatedAt: 0 },
      sampleTarget: { runtime: "host" },
      sampleAccounts: [
        { rateLimits: of("one", { session: used(1, 300) }) },
        { rateLimits: of("two", { session: used(2, 300) }) },
        { rateLimits: null },
      ],
    },
  }));
  assert.deepEqual(await quotas!(), [
    {
      ...{ provider: "sample", account: "one", at: resetsAt },
      windows: [{ kind: "month", used: 5, resetsAt }],
      groups: [
        {
          name: "Small models",
          windows: [
            { kind: "session", used: 80, resetsAt },
            { kind: "week", used: 40, resetsAt },
          ],
        },
        {
          name: "Large models",
          windows: [{ kind: "week", used: 7, resetsAt }],
        },
      ],
    },
    {
      ...{ provider: "sample", account: "two", at: resetsAt },
      windows: [{ kind: "session", used: 2, resetsAt }],
    },
  ]);
});

// Orca puts why it refused in the output of its command, which fails.
const refusal = (code: string, message = "") =>
  Object.assign(Error("private"), {
    stdout: JSON.stringify({ ok: false, error: { code, message } }),
  });

test("Orca lists every tool that it can start, but not a team of agents", async () => {
  const orca = createOrca(async (args) => {
    assert.deepEqual(args, ["agent", "installed"]);
    return {
      agents: [
        { id: "claude", name: "Claude", default: true },
        { id: "claude-agent-teams", name: "Claude Agent Teams" },
        { id: "sample", name: "Sample" },
      ],
    };
  });
  assert.deepEqual(await orca.tools(), [
    { id: "claude", name: "Claude" },
    { id: "sample", name: "Sample" },
  ]);
});

test("A tool without a list of models or of accounts can start in Orca", async () => {
  const answers: Record<string, Error> = {
    models: refusal("capability_unsupported"),
    list: refusal("invalid_argument"),
  };
  const { asked, orca } = asking();
  const f = createOrca(async (args) => {
    if (args[1] in answers) throw answers[args[1]];
    return {};
  });
  assert.deepEqual(await f.models("sample", "active"), []);
  assert.deepEqual(await f.accounts("sample"), [
    {
      ...{ id: "active", name: "Active account", usable: true },
      unlisted: true,
    },
  ]);
  // Another failure is not an answer.
  Object.assign(answers, { models: refusal("x"), list: Error("private") });
  await assert.rejects(f.models("sample", "active"));
  await assert.rejects(f.accounts("sample"));

  const started = await orca.launchIn(
    "/work",
    input({ provider: "sample", account: "active" }),
    async () => {},
  );
  assert.deepEqual(started, { agentId: "launched", account: "active" });
  // No account to select, and none to check.
  assert.deepEqual(
    asked.map((args) => args.slice(0, 4)),
    [["agent", "launch", "--agent", "sample"]],
  );
});

const starting = (answer: unknown) => {
  const orca = createOrca(async (args) => {
    if (answer instanceof Error) throw answer;
    return args[0] === "agent" ? answer : { launch: answer };
  });
  const request = input({ provider: "sample", account: "active" });
  const source = { root: "/app", handle: "repo-1", name: "App" };
  return [
    () => orca.launchIn("/work", request, async () => {}),
    () => orca.launch(source, "origin/main", "ducky/one", request),
  ];
};

test("Orca says why a tool has no chat, and then nothing started", async () => {
  for (const [code, why, message] of [
    ["structured_unsupported_on_host", "terminal"],
    ["structured_sessions_unavailable", "terminal"],
    ["chat_cannot_run_orca_commands", "terminal"],
    ["agent_cli_too_old", "old"],
    ["chat_runtime_not_installed", "runtime"],
    [
      ...["another", "terminal"],
      "Sample can't open as a chat here because it has none.",
    ],
  ])
    for (const start of starting(refusal(code, message)))
      await assert.rejects(start(), (error) => {
        assert.ok(error instanceof WithoutChat);
        assert.deepEqual([error.why, error.temporary], [why, true]);
        return true;
      });
  for (const start of starting(refusal("capability_unsupported")))
    await assert.rejects(start(), (error) => {
      assert.ok(error instanceof NotStarted && !error.temporary);
      assert.match(error.message, /Choose its default model/);
      return true;
    });
  // An agent may have started.
  for (const failure of [refusal("another"), Error("private")])
    for (const start of starting(failure))
      await assert.rejects(start(), (error) => !(error instanceof NotStarted));
});

test("A terminal that Orca opened in place of a chat is not a failed start", async () => {
  for (const [reason, why] of [
    ["structured_unsupported_on_host", "terminal"],
    ["agent_cli_too_old", "old"],
    ["structured_support_unknown", undefined],
    [undefined, undefined],
  ]) {
    const [inside, created] = starting({
      worktreeId: "repo-1::/ducky-test/new",
      outcome: { kind: "terminal", handle: "h" },
      receipt: { mode: "terminal", reason },
    });
    for (const [start, workspaceId] of [
      [inside, undefined],
      [created, "/ducky-test/new"],
    ] as const)
      await assert.rejects(start(), (error) => {
        assert.ok(error instanceof OpenedTerminal);
        assert.deepEqual([error.why, error.workspaceId], [why, workspaceId]);
        return true;
      });
  }
});

test("Orca says whose each account is, by its email and its organization", async () => {
  const answers: Record<string, unknown> = {
    claude: {
      ...{ activeAccountId: "a", systemDefaultEmail: "Me@example.com" },
      systemDefaultOrganizationUuid: "one",
      accounts: ["one", "two"].map((organizationUuid, i) => ({
        ...{ id: "ab"[i], email: "me@example.com", organizationUuid },
      })),
    },
    codex: {
      ...{ activeAccountId: null },
      accounts: [
        { id: "c", email: "me@example.com", providerAccountId: "one" },
      ],
      systemDefault: {
        ...{ authKind: "chatgpt", email: "me@example.com" },
        providerAccountId: "two",
      },
    },
    antigravity: {
      ...{ accounts: [], activeAccountId: null },
      systemDefaultEmail: "me@example.com",
    },
  };
  const f = createOrca(async (args) => answers[args.at(-1)!]);
  const [one, two] = ["one", "two"].map((o) =>
    ownerOf("claude", "me@example.com", o),
  );
  const read = async (provider: string) =>
    (await f.accounts(provider)).map((a) => [a.id, a.owner, !!a.usual]);
  assert.deepEqual(await read("claude"), [
    ["system", one, false],
    ["a", one, true],
    ["b", two, false],
  ]);
  assert.deepEqual(await read("codex"), [
    ["system", two, true],
    ["c", one, false],
  ]);
  assert.deepEqual(await read("antigravity"), [
    ["system", ownerOf("antigravity", "me@example.com"), true],
  ]);
  // Two of them could be of two organizations.
  const known = answers.claude as { accounts: object[] };
  known.accounts = [{ id: "a", email: "me@example.com" }];
  assert.deepEqual((await read("claude")).at(-1), ["a", undefined, true]);
});
