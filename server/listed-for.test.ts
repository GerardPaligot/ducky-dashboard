import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext } from "./context.ts";
import { memory } from "./repositories.fixture.ts";
import { world } from "./workflows.fixture.ts";

test("The check of one work asks Git about its own project, and keeps the agents of all", async (t) => {
  const w = await world(t);
  const own = (await w.read()).projects![0];
  const other = await w.addProject();
  for (const [id, path] of [
    ["agent-here", own.sourceId!],
    ["agent-there", other.sourceId!],
  ])
    w.state.agents.push({
      ...{ id, tool: "paseo", provider: "codex", title: "Work" },
      ...{ parsableTitle: "", status: "running", reusable: false },
      ...{ updatedAt: "2026-01-01T00:00:00Z", cwd: path, path },
    });
  const ducky = createContext(w.services, "https://ducky.example.com");
  t.after(() => ducky.close());
  // The first one also reads what is kept from then on.
  await ducky.listedFor(own.id);
  memory.asked();

  const catalog = await ducky.listedFor(own.id);
  const asked = memory.asked().map((question) => JSON.stringify(question));
  assert.ok(asked.some((q) => q.includes(own.sourceId)));
  assert.deepEqual(
    asked.filter((q) => q.includes(other.sourceId)),
    [],
  );
  assert.deepEqual(catalog.agents.map((a) => a.id).sort(), [
    "agent-here",
    "agent-there",
  ]);
});
