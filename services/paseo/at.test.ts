import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { type Command } from "../../server/computers/run.ts";
import { paseoProviders } from "../../server/fixture.ts";
import { onComputer } from "../../server/orchestrators/together.ts";
import { paseoOn } from "./server.ts";

const root = "/srv/app";
const data = "/account/.paseo-data";

// The Paseo of another computer, with one finished agent.
function world() {
  const there = pretend();
  there.folder(root);
  there.folder(data + "/agents/srv-app");
  const commands: Command[] = [];
  const agent = {
    ...{ id: "a1", name: "Agent", provider: "claude-personal/opus" },
    ...{ status: "idle", updatedAt: "2026-01-01T00:00:00Z", cwd: root },
    workspaceId: "main",
  };
  const answers: Record<string, unknown> = {
    daemon: { serverId: "server-1", home: "~/.paseo-data" },
    project: [{ projectId: "p1", name: "App", kind: "git", path: root }],
    workspace: [
      { workspaceId: "main", name: "Main", project: "App", cwd: root },
    ],
    ls: [agent],
    logs: {
      items: [{ type: "assistant_message", messageId: "m", text: "Done." }],
    },
    worktree: [{ cwd: "~/trees/one" }],
    run: { agentId: "new", workspaceId: "main" },
    send: { agentId: "a1", status: "sent" },
  };
  there.programs.paseo = (command) => {
    commands.push(command);
    const [, ...args] = command.argv;
    return args[0] === "provider" ? paseoProviders(args) : answers[args[0]];
  };
  const db = there.database(data + "/paseo.db");
  db.exec(`
    CREATE TABLE timeline_scopes (id INTEGER, agent_id TEXT, subagent_id TEXT, provider_switch TEXT);
    CREATE TABLE timeline_rows (scope_id INTEGER, seq_start INTEGER, retired_by INTEGER,
      turn_id TEXT, item_type TEXT, row TEXT);
    INSERT INTO timeline_scopes VALUES (1,'a1',NULL,NULL);
    INSERT INTO timeline_rows VALUES
      (1,1,NULL,'1','user_message','{"item":{"text":"Fix it"}}'),
      (1,2,NULL,'1','assistant_message','{"turnMetrics":[{}]}');
  `);
  db.close();
  const save = (name: string, value: unknown) => {
    const path = there.path(`${data}/agents/srv-app/${name}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
  };
  const tool = onComputer(paseoOn(there.link), there.computer);
  const id = there.computer + "_a1";
  return { answers, commands, id, save, there, tool };
}

test("The Paseo of another computer is asked there, and never as a host of this Mac", async () => {
  const { commands, there, tool } = world();
  const { agents } = (await tool.inventory())!;
  const place = there.computer + ":" + root;
  assert.deepEqual(
    agents.map((a) => [a.id, a.path, a.cwd, a.account, a.provider, a.url]),
    [
      [
        ...[there.computer + "_a1", place, place, "claude-personal"],
        ...["claude/opus", "paseo://h/server-1/agent/a1"],
      ],
    ],
  );
  await tool.launchIn(
    there.computer + "_main",
    {
      ...{ requestId: "r", provider: "claude", account: "claude" },
      ...{ name: "Agent", prompt: "Fix it" },
    },
    async () => {},
  );
  for (const { argv, unset } of commands) {
    assert.ok(!argv.includes("--host") && !argv.includes("host"));
    assert.ok(!argv.join(" ").includes(there.computer));
    // Nothing starts, stops or restarts its daemon.
    if (argv[1] === "daemon") assert.equal(argv[2], "status");
    assert.deepEqual(unset?.toSorted(), [
      ...["PASEO_AGENT_CWD", "PASEO_AGENT_ID", "PASEO_HOST"],
      "PASEO_WORKSPACE_ID",
    ]);
  }
});

test("Ducky reads what an agent did on another computer", async () => {
  const { id, save, there, tool } = world();
  assert.equal(await tool.completed(id), true);
  assert.deepEqual(await tool.asker!(id), { text: "Fix it", sure: true });
  assert.deepEqual(await tool.answer(id), { text: "Done.", whole: true });
  assert.deepEqual(await tool.firstRequests!([id]), new Map([[id, "Fix it"]]));
  assert.deepEqual(await tool.worktrees(there.computer + ":" + root), [
    there.computer + ":/account/trees/one",
  ]);
  save("a1", {
    id: "a1",
    requiresAttention: true,
    attentionReason: "finished",
  });
  const { agents } = (await tool.inventory())!;
  assert.deepEqual([agents[0].status, agents[0].unread], ["done", true]);
});

test("The conversations of an agent there are known, or the read fails", async () => {
  const { answers, id, save, there, tool } = world();
  const persistence = { provider: "codex", sessionId: "s1" };
  save("a1", { id: "a1", persistence });
  save("a2", {
    ...{ id: "a2", persistence: { ...persistence, sessionId: "s2" } },
    labels: { "paseo.parent-agent-id": "a1" },
  });
  const known = { provider: "codex", home: undefined };
  assert.deepEqual(await tool.records!([id]), [
    { ...known, agentId: id, sessions: ["s1"] },
    {
      ...{ ...known, agentId: there.computer + "_a2", sessions: ["s2"] },
      parentId: id,
    },
  ]);
  // An empty list would say that the agents are gone.
  answers.daemon = { serverId: "server-1", home: "/account/other" };
  await assert.rejects(tool.records!([id]));
  answers.daemon = { serverId: "server-1" };
  await assert.rejects(tool.records!([id]));
  there.become("away");
  await assert.rejects(tool.records!([id]), isAway);
  await assert.rejects(tool.completed(id), isAway);
});

test("Paseo says which agent started another one, here and there", async () => {
  const { answers, commands, id, there, tool } = world();
  const here = paseoOn(there.link);
  answers.inspect = { Id: "a1", ParentAgentId: "a0", Name: "Agent" };
  assert.equal(await here.parentOf!("a1"), "a0");
  assert.equal(await tool.parentOf!(id), there.computer + "_a0");
  assert.deepEqual(commands.at(-1)!.argv.slice(1), [
    ...["inspect", "--json", "--", "a1"],
  ]);
  answers.inspect = { Id: "a1", ParentAgentId: null };
  assert.equal(await tool.parentOf!(id), undefined);
  // It can answer about another agent, or not at all.
  for (const answer of [{ Id: "a12", ParentAgentId: null }, {}]) {
    answers.inspect = answer;
    await assert.rejects(tool.parentOf!(id));
  }
  there.become("away");
  await assert.rejects(tool.parentOf!(id), isAway);
});
