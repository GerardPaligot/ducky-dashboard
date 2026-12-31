import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Catalog } from "./orchestrators/index.ts";
import { createSlots } from "./slots.ts";
import { openStores } from "./storage/index.ts";
import { uuid } from "./workflows.fixture.ts";

test("The names of the bots are read once for a check, and only for another computer", () => {
  const stores = openStores();
  let reads = 0;
  const { list } = stores.bots;
  stores.bots.list = () => (reads++, list());
  const slots = createSlots(stores);
  const catalog = {
    ...{ agents: [], working: [], errors: [], absent: [], away: [] },
  } as unknown as Catalog;
  const launcher = {
    ...{ orchestrator: "orca", provider: "claude" },
    bot: { id: uuid(3), instructions: "" },
  } as const;
  const readsOf = (computer?: "computer-1a2b3c4d", bot = true) => {
    reads = 0;
    slots.held(catalog, {
      ...{ id: uuid(1), owner: uuid(1), sourceId: "/app", computer },
      launcher: bot ? launcher : { ...launcher, bot: undefined },
    });
    return reads;
  };
  assert.deepEqual([readsOf(), readsOf("computer-1a2b3c4d", false)], [0, 0]);
  assert.equal(readsOf("computer-1a2b3c4d"), 1);
  // Those that wait before it too.
  const computer = "computer-1a2b3c4d";
  for (const n of [11, 12, 13]) {
    const request = {
      ...{ ...launcher, account: "one", requestId: uuid(n), computer },
      ...{ projectId: uuid(9), taskId: String(n) },
      profile: "custom" as const,
      ...{ includeRelated: false, instructions: "", prompt: "Go." },
    } as const;
    stores.plans.add({
      ...{ id: request.requestId, title: "Sample", request },
      condition: { type: "pr", number: 3 },
      awaited: "A pull request",
      createdAt: new Date().toISOString(),
      state: {
        kind: "waiting",
        queue: { since: new Date().toISOString(), by: "mac" },
      },
    });
  }
  assert.equal(readsOf(computer), 1);
  stores.close();
});
