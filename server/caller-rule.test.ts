import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { cannotTell, forOwner } from "../shared/caller.ts";
import { type Refused } from "../shared/schema/refusals.ts";
import { isForOwner } from "./access.ts";
import { command, type Sent } from "./caller.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { keyOf } from "./final.fixture.ts";
import { OpenedTerminal } from "./orchestrators/tools.ts";
import { createDucky } from "./server.ts";
import { fakeServices } from "./services.fixture.ts";
import { automatic, uuid, world, type World } from "./workflows.fixture.ts";

const listed = async (w: Pick<World, "get" | "project">) => {
  const { body, status } = await w.get("refusals?project=" + w.project.id);
  assert.equal(status, 200, JSON.stringify(body));
  return body.refusals as Refused[];
};

// Every row of the database, apart from the refusals.
function saved({ dbPath }: World) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map(({ name }) => String(name))
    .filter((name) => name !== "refusals");
  const rows = tables.map((name) => [
    name,
    db.prepare(`SELECT * FROM "${name}"`).all(),
  ]);
  db.close();
  return JSON.stringify(rows);
}

const reviewing = { ...automatic, review: [uuid(2)] };

test("A bot changes nothing that no key opens, whatever key it has", async (t) => {
  const w = await world(t, reviewing);
  const request = await w.launch();
  const caller = "paseo:" + w.agent(request.requestId);
  const { csrf, origin } = w.page();
  const { local, routes } = createDucky(fakeServices);
  t.after(() => local.close());
  const before = { started: w.state.started.length, sent: w.state.sent.length };
  let owned = 0;
  for (const route of routes) {
    const path = route.path
      .replace(":id", crypto.randomUUID())
      .replace(/:\w+/, "1");
    if (!isForOwner(route)) continue;
    owned++;
    const ask = (more: Partial<Sent> = {}) =>
      command(origin, {
        ...{ method: route.method, path, caller, csrf },
        ...more,
      });
    assert.deepEqual(
      await ask(),
      { status: 403, body: { error: forOwner } },
      `${route.method} ${path}`,
    );
  }
  assert.ok(owned > 50, String(owned));
  // No key, one that ended, the one of another bot, and no token.
  w.write(request);
  await w.observe();
  const other = keyOf(w.state.sent[0].prompt);
  for (const key of [undefined, "e".repeat(43), other])
    for (const token of [csrf, undefined]) {
      const sent = { method: "POST", path: "/api/relay/link", caller, key };
      const { body } = await command(origin, { ...sent, csrf: token });
      assert.equal(body.error, forOwner);
    }
  assert.deepEqual(
    [w.state.started.length, w.state.sent.length],
    [before.started, before.sent + 1],
  );
  const [{ action, count, ...rest }, ...more] = await listed(w);
  assert.deepEqual([more, action, count], [[], "pair", owned + 6]);
  assert.equal(rest.agentId, w.agent(request.requestId));
  assert.deepEqual(
    [rest.launch, rest.taskId, rest.botId],
    [request.requestId, request.taskId, uuid(1)],
  );
  await w.restart();
  assert.equal((await listed(w))[0].count, owned + 6);
});

test("A refused change saves only the refusal, and reading stays allowed", async (t) => {
  const w = await world(t);
  const { requestId } = await w.launch();
  const caller = "paseo:" + w.agent(requestId);
  const { csrf, origin } = w.page();
  const before = saved(w);
  const event = {
    ...{ method: "POST", path: "/api/events", csrf, action: "event" },
    body: { project: w.project.id, type: "ci" },
  };
  for (const [caller, says] of [
    ["paseo:" + w.agent(requestId), forOwner],
    ["unclear", cannotTell],
    [null, /^This command is older than Ducky\. Run npm run setup/],
    ["what is this", /^This command is older/],
  ] as const) {
    const { body, status } = await command(origin, { ...event, caller });
    assert.equal(status, 403);
    if (typeof says === "string") assert.equal(body.error, says);
    else assert.match(body.error, says);
  }
  assert.equal(saved(w), before);
  assert.deepEqual(
    (await listed(w)).map((r) => [r.action, r.count]),
    [["event", 1]],
  );
  // Another action than a name counts as another one.
  await command(origin, { ...event, caller, action: "<b>" });
  assert.ok((await listed(w)).some((r) => r.action === "other"));
  for (const path of ["/api/here", "/api/events?project=" + w.project.id])
    for (const reader of [caller, "unclear", null])
      assert.equal(
        (await command(origin, { path, caller: reader })).status,
        200,
      );
  // A terminal and an agent of the owner.
  for (const own of ["none", "paseo:mine"]) {
    const { body, status } = await command(origin, {
      ...{ path: "/api/command", caller: own },
    });
    assert.deepEqual([status, body], [200, { csrf }]);
    const sent = await command(origin, { ...event, caller: own });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
  }
});

test("An agent that a bot started is refused, and one that nobody can read is unclear", async (t) => {
  const w = await world(t);
  const { requestId } = await w.launch();
  const bot = w.agent(requestId);
  const parents: Record<string, string | undefined> = {
    ...{ child: bot, grandchild: "child", own: "first", first: undefined },
    ...{ one: "two", two: "one" },
  };
  const asked: string[] = [];
  const [tool] = w.services.orchestrators;
  tool.parentOf = async (id) => {
    asked.push(id);
    if (id === "silent") throw Error("private");
    // One that never ends.
    if (id.startsWith("n")) return "n" + id;
    return parents[id];
  };
  const { origin } = w.page();
  const says = async (caller: string) => {
    asked.length = 0;
    const answer = await command(origin, { path: "/api/command", caller });
    return answer.body.error;
  };
  for (const id of ["child", "grandchild"]) {
    assert.equal(await says("paseo:" + id), forOwner);
    assert.ok(!asked.includes(bot));
  }
  assert.deepEqual(
    (await listed(w)).map((r) => [r.agentId, r.count]),
    [[bot, 2]],
  );
  for (const id of ["own", "one"])
    assert.equal(await says("paseo:" + id), undefined);
  for (const caller of ["paseo:silent", "elsewhere:x", "paseo:n"])
    assert.equal(await says(caller), cannotTell);
  assert.equal(asked.length, 10);
  // What Ducky started is known without a question.
  assert.equal(await says("paseo:silent paseo:" + bot), forOwner);
  assert.deepEqual(asked, []);
});

test("On another computer, only an agent that Ducky started there is a bot", async (t) => {
  const f = await farWorld(t);
  const { requestId } = await f.start(f.onIt());
  const { origin } = f.w.page();
  const caller = "paseo:far-" + requestId;
  const pair = { method: "POST", path: "/api/relay/link" };
  const { connect } = f.there;
  const there = await command(origin, { ...pair, caller, connect });
  assert.equal(there.body.error, forOwner);
  const [{ agentId }, ...more] = await listed(f.w);
  assert.deepEqual([agentId, more], [`${f.computer}_far-${requestId}`, []]);
  // The sentence of before stays for everybody else there.
  for (const other of ["none", "paseo:mine"]) {
    const answer = await command(origin, { ...pair, caller: other, connect });
    assert.match(answer.body.error, /^Only an agent with its key/);
  }
  // The same ID here is an agent of the owner.
  const here = await command(origin, { path: "/api/command", caller });
  assert.equal(here.status, 200);
});

test("Three refusals are in Needs you, until the owner saw them", async (t) => {
  const w = await world(t);
  // As the installed version keeps what the page read.
  w.services.shared = true;
  await w.restart();
  const { requestId } = await w.launch();
  const agentId = w.agent(requestId);
  const needs = async () => {
    assert.equal((await w.get("snapshot")).status, 200);
    const { body, status } = await w.get("needs");
    assert.equal(status, 200, JSON.stringify(body));
    return body.items.filter((i: { kind: string }) => i.kind === "Refused");
  };
  const { origin } = w.page();
  const refuse = () =>
    command(origin, { path: "/api/command", caller: "paseo:" + agentId });
  for (let i = 0; i < 2; i++) await refuse();
  assert.deepEqual(await needs(), []);
  await refuse();
  const [need, ...more] = await needs();
  assert.deepEqual(more, []);
  assert.equal(need.title, "Bot 1 · Issue 1");
  assert.match(need.detail, /^3 commands .*: ducky pair\.$/);
  assert.deepEqual(
    need.projects.map((p: { id: string }) => p.id),
    [w.project.id],
  );
  assert.equal((await w.post("refusals/seen", {})).status, 400);
  assert.equal((await w.post("refusals/seen", { agentId })).status, 200);
  assert.deepEqual(await needs(), []);
  // The Overview keeps it.
  assert.equal((await listed(w))[0].count, 3);
  assert.equal((await w.get("refusals?project=x")).status, 404);
  // A project that the owner removed shows none.
  await refuse();
  const shown = async () => (await w.get("snapshot")).body.refusals;
  assert.equal((await shown()).length, 1);
  const removed = await w.post("projects/remove", { sourceId: w.root });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(await shown(), undefined);
});

test("A bot that Orca opened in a terminal changes nothing", async (t) => {
  const w = await world(t, automatic, "orca");
  const orca = w.services.orchestrators.find((o) => o.id === "orca")!;
  const start = async () => {
    throw new OpenedTerminal("terminal");
  };
  const { csrf, origin } = w.page();
  const sends = () =>
    command(origin, {
      ...{ method: "POST", path: "/api/events", csrf, caller: "orca:" },
      ...{ action: "event", body: { project: w.project.id, type: "ci" } },
    });
  // Claude Code of the owner, in the same place.
  assert.equal((await sends()).status, 200);
  Object.assign(orca, { launch: start, launchIn: start });
  await w.launch();
  assert.deepEqual(await sends(), {
    ...{ status: 403, body: { error: cannotTell } },
  });
});
