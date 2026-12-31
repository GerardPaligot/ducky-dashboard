import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Bot } from "../shared/schema/bots.ts";
import { openCosts } from "./storage/costs.ts";
import { openProjects } from "./storage/projects.ts";
import { uuid, world } from "./workflows.fixture.ts";

test("The model that agents really used says which bots share it", async (t) => {
  const w = await world(t, { review: [uuid(2), uuid(5)] });
  const costs = openCosts(w.dbPath);
  const projects = openProjects(w.dbPath);
  t.after(() => (costs.close(), projects.close()));
  const shown = async () => (await w.read()).sameModel;
  const set = async (n: number, settings: Partial<Bot["settings"]>) => {
    const bot = w.bots.find((b) => b.id === uuid(n))!;
    const next = { ...bot, settings: { ...bot.settings, ...settings } };
    const saved = await w.post("bots", { type: "save", bots: [next] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
  };
  // Both reviewers have the default of the same account, as the Implementer.
  assert.deepEqual(await shown(), [
    { botId: uuid(2), as: uuid(1) },
    { botId: uuid(5), as: uuid(1) },
  ]);
  await set(2, { model: "fake-two" });
  await set(5, { model: "fake-one" });
  assert.deepEqual(await shown(), []);
  // An agent of the Implementer used this one by default, and its helper another one.
  const started = (agentId: string, second: number, more: object = {}) => {
    const requestId = crypto.randomUUID();
    projects.reserve(
      {
        ...{ requestId, projectId: w.project.id, profile: "auto" },
        ...{ provider: "codex", orchestrator: "paseo", account: "codex" },
        ...{ agentId, status: "started" },
        createdAt: `2026-01-01T10:00:0${second}.000Z`,
        ...more,
      },
      requestId,
    );
  };
  started("one", 1);
  const message = (id: string, model: string, second: number, inside = {}) => ({
    ...{ id, model, input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    ...{ cacheWriteLong: 0, at: `2026-01-01T10:00:0${second}.000Z` },
    ...inside,
  });
  const used = (agentId: string, model: string) => ({
    ...{ file: agentId, agentId, compactions: [], state: {} as never },
    messages: [message(agentId, model, 1)],
  });
  costs.save([
    {
      ...{ file: "one", agentId: "one", compactions: [], state: {} as never },
      messages: [
        message("a", "fake-one[1m]", 1),
        message("b", "fake-two", 2, { inside: "helper" }),
      ],
    },
  ]);
  assert.deepEqual(await shown(), [{ botId: uuid(5), as: uuid(1) }]);
  // The settings of a start in an older agent say nothing about its model, and neither do
  // those in another tool.
  costs.save([used("older", "fake-two"), used("other", "fake-one")]);
  started("older", 5, { existingAgentId: "older" });
  started("other", 6, { orchestrator: "orca", model: "fake-two" });
  assert.deepEqual(await shown(), [{ botId: uuid(5), as: uuid(1) }]);
  // The newest start with a known model counts, and one without a record does not.
  costs.save([used("newer", "fake-two")]);
  started("newer", 7);
  started("unknown", 8);
  assert.deepEqual(await shown(), [{ botId: uuid(2), as: uuid(1) }]);
  // A last request without a name says nothing, so the one before it counts.
  const unnamed = (agentId: string, model?: string) => ({
    ...{ file: agentId, agentId, compactions: [], state: {} as never },
    messages: [
      ...(model ? [message(agentId + "-1", model, 1)] : []),
      message(agentId + "-2", "unknown", 2),
    ],
  });
  await set(2, { model: "fake-three" });
  await set(5, { model: "fake-four" });
  costs.save([unnamed("three", "fake-two"), unnamed("four", "fake-five")]);
  started("three", 8, { model: "fake-three" });
  started("four", 9, { model: "fake-four" });
  assert.deepEqual(await shown(), [{ botId: uuid(2), as: uuid(1) }]);
  // Without any name, the chosen model decides.
  await set(2, { model: "fake-six" });
  await set(5, { model: "fake-seven" });
  costs.save([unnamed("six"), unnamed("seven")]);
  started("six", 8, { model: "fake-six" });
  started("seven", 9, { model: "fake-seven" });
  assert.deepEqual(await shown(), []);
  await set(2, { model: undefined });
  // One that does not review is not compared.
  await w.post("workflows", {
    ...{ type: "save", workflow: { ...w.workflow, review: [uuid(5)] } },
  });
  assert.deepEqual(await shown(), []);
});
