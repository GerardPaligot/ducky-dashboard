import { fakeServices } from "../../server/services.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDucky } from "../../server/server.ts";
import { answer, routes } from "./server.ts";

const ask = async (path: string, value?: unknown) => {
  const response = await answer(
    path,
    value === undefined ? {} : { method: "POST", body: JSON.stringify(value) },
  );
  return { status: response.status, body: await response.json() };
};

test("the demo answers the same requests as the server", () => {
  const names = (list: { method: string; path: string }[]) =>
    list.map(({ method, path }) => method + " " + path).sort();
  const ducky = createDucky(fakeServices);
  assert.ok(ducky.routes.length > 1);
  assert.deepEqual(names(routes), names(ducky.routes));
});

test("the demo remembers a change and refuses what it cannot do", async () => {
  const kept = { taskId: "1004", agentId: "demo-4" };
  assert.deepEqual(await ask("/api/kept", kept), {
    status: 200,
    body: { ok: true },
  });
  const { body } = await ask("/api/snapshot");
  assert.deepEqual(body.kept, { "1004": "demo-4" });
  const refused = await ask("/api/projects/missing");
  assert.equal(refused.status, 404);
  assert.equal(typeof refused.body.error, "string");
});
