import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { ownerOf } from "../../server/account-owner.ts";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { onComputer } from "../../server/orchestrators/together.ts";
import { type Orchestrator } from "../../server/orchestrators/index.ts";
import { NotStarted } from "../../server/refusal.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orcaOn } from "./server.ts";
import { orcaThere } from "./there.fixture.ts";

// `here` is the Orca of this Mac.
function world(
  answer: (args: string[]) => unknown = () => ({}),
  { here = () => {}, isPaired = true } = {},
) {
  const there = pretend();
  const asked: string[][] = [];
  const orca = orcaThere(there, undefined, answer);
  const raw = (name: string) =>
    orcaOn(there.link, isPaired ? "pairing" : undefined, name, async (args) => {
      asked.push(args);
      return here();
    });
  const place = there.computer + ":/srv/app";
  const agent = {
    ...{ id: there.computer + "_one", cwd: place, orchestrator: "orca" },
    workspace: { id: place, name: "App" },
  } as Agent;
  return {
    ...{
      agent,
      asked,
      orca,
      there,
      tool: onComputer(raw("Linux"), there.computer),
    },
    // The adapter that Ducky makes when the owner renames the computer.
    again: (name: string) => onComputer(raw(name), there.computer),
  };
}

const [one, two] = ["one", "two"].map((id) => ({
  ...{ id, email: "me@example.com", organizationUuid: id },
}));

const input = (account: string) => ({
  ...{ requestId: "r-" + account, provider: "claude", account },
  ...{ name: "Agent", prompt: "Fix it" },
});

const running = (sessionId: string) => ({
  worktreeId: "app::/srv/app",
  outcome: { kind: "structured", sessionId },
});

// The Orca there, with two accounts. It starts each agent on the active one.
function accounts() {
  const used: (string | null)[] = [];
  const events = { during: undefined as (() => void) | undefined };
  const w = world(async () => {
    await sleep(5);
    used.push(orca.active);
    events.during?.();
    return running("agent-" + used.length);
  });
  const { orca } = w;
  orca.accounts = [one, two];
  const workspace = w.there.computer + ":/srv/app";
  return {
    ...{ ...w, events, orca, used },
    start: (tool: Orchestrator, account: string) =>
      tool.launchIn(workspace, input(account), async () => {}),
  };
}

test("The accounts there and the starts are those of the Orca there, and no other one is asked", async () => {
  const { asked, orca, start, there, tool, used } = accounts();
  orca.own = {
    ...{ systemDefaultEmail: "me@example.com" },
    systemDefaultOrganizationUuid: "three",
  };
  orca.active = "two";
  const found = await tool.accounts("claude");
  assert.deepEqual(
    found.map(({ id, owner, usual }) => [id, owner, usual]),
    [
      ["system", ownerOf("claude", "me@example.com", "three"), undefined],
      ["one", ownerOf("claude", "me@example.com", "one"), undefined],
      ["two", ownerOf("claude", "me@example.com", "two"), true],
    ],
  );
  const { account } = await start(tool, "one");
  assert.deepEqual([account, used], ["one", ["one"]]);
  assert.ok(orca.asked.some((args) => args[1] === "select"));
  assert.deepEqual(asked, []);
  for (const args of orca.asked)
    assert.ok(!args.join(" ").includes(there.computer));
  // Orca lists the accounts of some tools only.
  assert.deepEqual(await tool.accounts("sample"), [
    {
      ...{ id: "active", name: "Active account", usable: true },
      unlisted: true,
    },
  ]);
  there.become("away");
  await assert.rejects(tool.accounts("claude"), isAway);
});

test("Starts with two accounts at the same time never mix them, also after a new name of the computer", async () => {
  const { again, orca, start, tool, used } = accounts();
  const renamed = again("Another name");
  const wanted = ["one", "two", "one", "two"];
  const done = await Promise.all(
    wanted.map((account, i) => start(i % 3 ? renamed : tool, account)),
  );
  assert.deepEqual(used, wanted);
  assert.deepEqual(
    done.map((d) => d.account),
    wanted,
  );
  assert.equal(orca.active, "two");
});

test("An account that Orca did not select there starts nothing, and one that changed is not reported as right", async () => {
  const { events, orca, start, tool, used } = accounts();
  orca.selects = false;
  await assert.rejects(start(tool, "one"), NotStarted);
  assert.deepEqual(used, []);
  orca.selects = true;
  // Somebody selects another one there while the agent starts.
  events.during = () => (orca.active = "two");
  const { account } = await start(tool, "one");
  assert.deepEqual([account, used], [undefined, ["one"]]);
});

test("The Orca of this Mac opens an agent of another computer, or says where it is", async () => {
  let works = true;
  const here = () => {
    if (!works) throw Error("private");
  };
  const { agent, asked, there, tool } = world(undefined, { here });
  await tool.open!(agent);
  assert.deepEqual(asked, [
    [
      ...["open", "--new-window", "path:/srv/app"],
      ...["--host", "runtime:pairing"],
    ],
  ]);
  works = false;
  await assert.rejects(tool.open!(agent), {
    message: "Orca cannot show this agent from here. Open it in Orca on Linux.",
  });
  await assert.rejects(tool.openFile!(there.computer + ":/srv/app", "a.md"), {
    message: "Orca cannot show this file from here. Open it in Orca on Linux.",
  });
  assert.equal(asked.length, 2);
  // Without a pairing, it asks nobody.
  const alone = world(undefined, { isPaired: false });
  await assert.rejects(alone.tool.open!(alone.agent), /Orca cannot show this/);
  assert.deepEqual([alone.asked, alone.orca.asked], [[], []]);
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
