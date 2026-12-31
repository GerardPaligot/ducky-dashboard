import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerOf } from "../../server/account-owner.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import { providerOf } from "../../shared/tool-names.ts";
import { createPaseo } from "./server.ts";

const root = "/ducky-test/project";

// Paseo with these rows in its list, and what the diagnostic of each one begins with.
function withRows(
  rows: {
    provider: string;
    label: string;
    base: string | Error;
    status?: string;
    enabled?: string;
  }[],
  answers: Record<string, unknown> = {},
) {
  const asked: string[] = [];
  const count = { lists: 0 };
  const tool = createPaseo(async (args) => {
    if (args[0] !== "provider") return answers[args[0]] ?? [];
    if (args[1] === "models") return answers.models;
    if (args[1] === "ls") count.lists++;
    if (args[1] === "ls")
      return rows.map(
        ({ enabled = "Enabled", label, provider, status = "available" }) => ({
          ...{ enabled, label, provider, status },
        }),
      );
    asked.push(args[2]);
    const { base } = rows.find((r) => r.provider === args[2])!;
    if (base instanceof Error) throw base;
    return { provider: args[2], diagnostic: base + "\n  Fine" };
  });
  return { asked, count, tool };
}

const claude = { provider: "claude", label: "Claude", base: "Claude Code" };
const second = {
  ...{ provider: "claude-personal", label: "Mine", base: "Claude Code" },
};
const sample = { provider: "sample", label: "Sample", base: "Sample" };

test("Paseo's tools are what its providers are based on, each one once", async () => {
  const { asked, tool } = withRows([
    ...[claude, second, { ...sample, enabled: "Disabled" }],
    { provider: "sample-local", label: "Local Sample", base: "Sample" },
    { provider: "off", label: "Off", base: "Off", enabled: "Disabled" },
    { provider: "gone", label: "Gone", base: "Gone", status: "unavailable" },
    { provider: "broken", label: "Broken", base: "Broken", status: "error" },
    { provider: "silent", label: "Silent", base: Error("private") },
  ]);
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await tool.tools(), [
      { id: "claude", name: "Claude" },
      // By the label of the tool, also when it is off itself.
      { id: "sample", name: "Sample" },
      { id: "silent", name: "Silent", unread: true },
    ]);
  // Each one can leave a process behind, so nothing is asked twice.
  assert.deepEqual(asked, ["claude-personal", "sample-local", "silent"]);
  assert.deepEqual(
    (await tool.accounts("sample")).map((a) => [a.id, a.usable]),
    [
      ["sample-local", true],
      // It can be one too, and nobody can say it now.
      ["silent", false],
    ],
  );
});

test("The first list of Paseo's tools is one command, whatever its providers are based on", async () => {
  const other = { provider: "other", label: "Other", base: "Other" };
  const { asked, count, tool } = withRows([claude, sample, other]);
  assert.equal((await tool.tools()).length, 3);
  assert.deepEqual(asked, ["sample", "other"]);
  assert.equal(count.lists, 1);
});

test("A second account of a tool in Paseo is not a tool of its own", async () => {
  const agent = {
    ...{ id: "one", name: "Agent", provider: "claude-personal" },
    ...{ status: "idle", workspaceId: "ws", updatedAt: "2026-01-01" },
    cwd: root,
  };
  const answers = {
    project: [{ projectId: "p", name: "P", path: root, kind: "git" }],
    workspace: [{ workspaceId: "ws", name: "Main", project: "P", cwd: root }],
    ls: [agent],
  };
  const { tool } = withRows([claude, second], answers);
  const [known] = (await tool.inventory())!.agents;
  assert.equal(known.provider.split("/")[0], "claude");
  assert.deepEqual(
    [known.account, known.unknownTool],
    ["claude-personal", undefined],
  );
  assert.deepEqual(
    (await tool.accounts("claude")).map((a) => a.id),
    ["claude", "claude-personal"],
  );
  assert.deepEqual(await tool.accounts("codex"), []);

  // Nobody can say what it is, so it takes no message.
  const silent = withRows([claude, { ...second, base: Error() }], answers);
  const [unknown] = (await silent.tool.inventory())!.agents;
  assert.equal(unknown.unknownTool, true);
  const shown: Agent = {
    ...unknown,
    ...{ orchestrator: "paseo", canOpen: false, canStop: true },
  };
  assert.equal(providerOf(shown), undefined);
});

test("A tool without a list of models starts in Paseo with its own default model", async () => {
  const asked: string[][] = [];
  const state = { models: [] as unknown[] | Error };
  const tool = createPaseo(async (args) => {
    asked.push(args);
    if (args[0] === "run") return { agentId: "agent", status: "running" };
    if (state.models instanceof Error) throw state.models;
    return state.models;
  });
  assert.deepEqual(await tool.models("sample", "sample"), []);
  assert.deepEqual(asked, [["provider", "models", "sample", "--json"]]);
  asked.length = 0;
  const input = { requestId: "one", name: "Name", prompt: "Look at it." };
  await tool.launchIn(
    "ws",
    { ...input, provider: "sample", account: "sample" },
    async () => {},
  );
  const [[command, ...options]] = asked;
  assert.equal(command, "run");
  assert.equal(options[options.indexOf("--provider") + 1], "sample");
  assert.ok(!options.some((o) => ["--model", "--thinking"].includes(o)));
  // A failure is not an empty list.
  state.models = Error("private");
  await assert.rejects(tool.models("sample", "sample"));
});

test("A model of Paseo can have a name with a path", async () => {
  const id = "sample-ai/large:free";
  const { tool } = withRows([sample], {
    models: [{ id, model: "Large", thinkingOptionIds: [] }],
  });
  const [model] = await tool.models("sample", "sample");
  assert.equal(launchModels.parse([model])[0].id, id);
});

test("Paseo says whose an account is only when its tool says it", async () => {
  const about = (organization: string) =>
    `Claude Code\n  Auth: { "email": "me@example.com", "orgId": "${organization}" }`;
  const { tool } = withRows([
    { ...claude, base: about("one") },
    { ...second, base: about("two") },
    { provider: "codex", label: "Codex", base: "Codex\n  Signed in" },
  ]);
  assert.deepEqual(
    (await tool.accounts("claude")).map((a) => a.owner),
    ["one", "two"].map((id) => ownerOf("claude", "me@example.com", id)),
  );
  assert.deepEqual(await tool.accounts("codex"), [
    { id: "codex", name: "Codex", usable: true, unread: undefined },
  ]);
});
