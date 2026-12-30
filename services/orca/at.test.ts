import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { onComputer } from "../../server/orchestrators/together.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orcaOn } from "./server.ts";

function world(answer: (args: string[]) => unknown = () => ({})) {
  const there = pretend();
  const asked: { args: string[]; environment?: string }[] = [];
  const raw = orcaOn(
    there.link,
    "pairing",
    "Linux",
    async (args, environment) => {
      asked.push({ args, environment });
      return answer(args);
    },
  );
  const place = there.computer + ":/srv/app";
  const agent = {
    ...{ id: there.computer + "_one", cwd: place, orchestrator: "orca" },
    workspace: { id: place, name: "App" },
  } as Agent;
  return { agent, asked, there, tool: onComputer(raw, there.computer) };
}

test("The account of a tool there never comes from the accounts of this Mac", async () => {
  const { asked, there, tool } = world();
  const only = (name: string) => [
    { id: "active", name, usable: true, unlisted: true },
  ];
  const unnamed = only("Signed-in account");
  assert.deepEqual(await tool.accounts("claude"), unnamed);
  there.programs.claude = ({ argv }) => {
    assert.deepEqual(argv, ["claude", "auth", "status"]);
    return { loggedIn: true, email: "me@example.com" };
  };
  there.programs.codex = () => "Logged in using ChatGPT\n";
  assert.deepEqual(await tool.accounts("claude"), only("me@example.com"));
  assert.deepEqual(
    await tool.accounts("codex"),
    only("Logged in using ChatGPT"),
  );
  assert.deepEqual(await tool.accounts("sample"), unnamed);
  // A start there also asks Orca for no account, and changes none.
  const input = {
    ...{ requestId: "r", provider: "claude", account: "active" },
    ...{ name: "Agent", prompt: "Fix it" },
  };
  await tool
    .launchIn(there.computer + ":/srv/app", input, async () => {})
    .catch(() => {});
  assert.ok(asked.length);
  for (const { args, environment } of asked) {
    assert.notEqual(args[0], "account");
    assert.equal(environment, "pairing");
    assert.ok(!args.join(" ").includes(there.computer));
  }
  there.become("away");
  await assert.rejects(tool.accounts("claude"), isAway);
});

test("The Orca of this Mac opens an agent of another computer, or says where it is", async () => {
  let works = true;
  const { agent, asked, there, tool } = world(() => {
    if (!works) throw Error("private");
  });
  await tool.open!(agent);
  assert.deepEqual(asked, [
    {
      args: [
        ...["open", "--new-window", "path:/srv/app"],
        ...["--host", "runtime:pairing"],
      ],
      environment: undefined,
    },
  ]);
  works = false;
  await assert.rejects(tool.open!(agent), {
    message: "Orca cannot show this agent from here. Open it in Orca on Linux.",
  });
  await assert.rejects(tool.openFile!(there.computer + ":/srv/app", "a.md"), {
    message: "Orca cannot show this file from here. Open it in Orca on Linux.",
  });
  assert.equal(asked.length, 2);
});

test("What an agent did there is unknown without its record, never nothing", async () => {
  const { agent, there, tool } = world();
  const unread = [{ agentId: agent.id, unread: true }];
  assert.deepEqual(await tool.records!([agent.id]), unread);
  const db = there.database("/account/.config/orca/agent-session-domain.db");
  assert.deepEqual(await tool.records!([agent.id]), unread);
  db.exec(
    "CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT)",
  );
  db.prepare("INSERT INTO agent_session_records VALUES ('one', ?)").run(
    JSON.stringify({
      provider: "codex",
      providerHandleChain: [
        { handle: { threadId: "t1" } },
        { handle: { sessionId: "s1", threadId: "no" } },
      ],
    }),
  );
  db.close();
  assert.deepEqual(await tool.records!([agent.id]), [
    {
      ...{ agentId: agent.id, provider: "codex", home: undefined },
      sessions: ["t1", "s1"],
    },
  ]);
  there.become("away");
  await assert.rejects(tool.records!([agent.id]), isAway);
});
