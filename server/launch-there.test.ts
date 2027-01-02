import "../testing/setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { confirms, terminal } from "../command/flow.fixture.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { refused } from "./designs.fixture.ts";
import { designed } from "./designs-there.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

// A message to an agent that works on another computer.

const text = "Keep the old names.";

test("A change that the owner asks for reaches the designer there once, also after its computer was away", async (t) => {
  const f = await farWorld(t);
  const { id, shown } = await designed(f);
  const { version } = (await f.w.get("designs/" + id)).body.now;
  const request = {
    type: "change",
    id,
    requestId: randomUUID(),
    version,
    text,
  };
  f.there.become("away");
  refused(await f.w.post("designs", request), 409, /does not answer/);
  f.there.become("ready");
  assert.equal(f.state.sent.length, 0);
  for (let i = 0; i < 2; i++) {
    const { status, body } = await f.w.post("designs", request);
    assert.equal(status, 200, JSON.stringify(body));
  }
  assert.deepEqual(
    f.state.sent.map((m) => [m.id, m.prompt.includes(text)]),
    [["far-" + id, true]],
  );
  assert.deepEqual(f.w.state.sent, []);
  assert.equal((await shown()).kind, "working");
});

test("ducky refuse reaches the designer there", async (t) => {
  const f = await farWorld(t);
  const { id, shown } = await designed(f);
  await confirms(terminal(f.w).act, "refuse", "1", text);
  assert.deepEqual(
    f.state.sent.map((m) => [m.id, m.prompt.includes(text)]),
    [["far-" + id, true]],
  );
  assert.equal((await shown()).kind, "working");
});

test("A second opinion reaches the designer there once, also after its computer was away", async (t) => {
  const f = await farWorld(t);
  const { id, shown, tree } = await designed(f);
  const challenger: Bot = {
    ...{ ...f.w.bots[0], id: uuid(8), name: "Bot 8", kind: "challenger" },
    instructions: "Doubt.",
  };
  const saved = await f.w.post("bots", { type: "save", bots: [challenger] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const detail = async () => (await f.w.get("designs/" + id)).body;
  const { workflow: _, ...request } = f.onIt({
    profile: "challenger",
    design: { kind: "challenge", version: (await detail()).now.version },
    bot: { id: challenger.id, instructions: challenger.instructions },
  });
  const asked = await f.w.post("designs", { type: "challenge", id, request });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  writeFileSync(join(tree, "specs/issue-1-opinion.md"), "It loses a page.");
  f.w.pass(1);
  f.set("far-" + request.requestId, { status: "done" });
  const { message, version } = (await detail()).opinion;
  const sent = { type: "send", id, requestId: randomUUID(), version, message };
  f.there.become("away");
  refused(await f.w.post("designs", sent), 409, /does not answer/);
  f.there.become("ready");
  assert.equal(f.state.sent.length, 0);
  for (let i = 0; i < 2; i++) {
    const { status, body } = await f.w.post("designs", sent);
    assert.equal(status, 200, JSON.stringify(body));
  }
  assert.deepEqual(f.state.sent, [{ id: "far-" + id, prompt: message }]);
  assert.equal((await shown()).kind, "working");
});

test("A message that names another computer than the one of its agent is refused", async (t) => {
  const f = await farWorld(t);
  f.w.state.listed = true;
  const { requestId } = await f.w.launch({
    ...f.w.approved(),
    workflow: undefined,
  });
  const agent = f.w.agent(requestId);
  f.w.end(agent);
  const message = f.onIt({
    ...{ profile: "custom", existingAgentId: agent, workflow: undefined },
  });
  refused(await f.w.post("launch", message), 409, /stays there/);
  assert.deepEqual([f.state.sent, f.w.state.sent], [[], []]);
});
