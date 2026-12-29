import "../testing/setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { approving } from "./designs.fixture.ts";
import { automatic, lead, world } from "./workflows.fixture.ts";

// The owner starts a conversation in the place of one that is lost.

test("A conversation in the place of one that nobody confirmed says why", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  const { requestId: work } = await w.launch();
  w.state.opening = () => {
    throw Error("No answer.");
  };
  await w.observe();
  w.state.opening = undefined;
  w.pass(30);
  const [lost] = (await w.read()).talks!;
  assert.equal(lost.state.kind, "failed");
  const start = { work, id: randomUUID(), replaces: lost.id };
  const { status, body } = await w.post("talks", start);
  assert.equal(status, 200, JSON.stringify(body));
  const talks = (await w.read()).talks!;
  assert.deepEqual(
    talks.map((k) => [k.id, k.after]),
    [
      [
        start.id,
        "Paseo did not confirm the start of the earlier conversation.",
      ],
    ],
  );
});

test("While a task is at its design, its lost conversation can have a successor", async (t) => {
  const s = await approving(t);
  await s.reading();
  const [lost] = (await s.read()).talks!;
  s.state.agents = s.state.agents.filter((a) => a.id !== lost.agentId);
  s.pass(30);
  const { designs, talks } = await s.read();
  assert.equal(talks![0].state.kind, "gone");
  // The page finds the work and the teammate in the design.
  const [{ builder, chief }] = designs!;
  assert.equal(builder.requestId, lost.work);
  assert.deepEqual(chief, { botId: lead, orchestrator: "paseo" });
  const start = { work: lost.work, id: randomUUID(), replaces: lost.id };
  const { status, body } = await s.post("talks", start);
  assert.equal(status, 200, JSON.stringify(body));
  const [now] = (await s.read()).talks!;
  assert.equal(now.id, start.id);
  assert.match(now.after!, /no longer in Paseo/);
});

test("The page knows the tool that was approved for the conversation, also after a change", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  await w.launch();
  const chief = w.bots.find((b) => b.id === lead)!;
  const settings = { ...chief.settings, orchestrator: "orca" as const };
  const bots = [{ ...chief, settings }];
  const saved = await w.post("bots", { type: "save", bots });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual((await w.run()).chief, {
    ...{ botId: lead, orchestrator: "paseo" },
  });
});
