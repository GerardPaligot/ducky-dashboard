import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo } from "node:net";
import { fakeServices } from "./services.fixture.ts";
import { createDucky } from "./server.ts";

const header = "X-Ducky-Changed";

test("Each answer to a change says when Ducky made it, and in which run", async (t) => {
  const { local, routes } = createDucky({
    ...fakeServices,
    readSources: async () => ({ tasks: [], prs: [], errors: {} }),
  });
  local.listen(0, "127.0.0.1");
  t.after(() => local.close());
  await once(local, "listening");
  const origin = "http://127.0.0.1:" + (local.address() as AddressInfo).port;
  const read = () => fetch(origin + "/api/snapshot");
  const first = await read();
  assert.equal(first.headers.get(header), null);
  const { csrf } = await first.json();
  const post = (path: string, body: unknown, token = csrf) =>
    fetch(origin + path, {
      method: "POST",
      headers: {
        ...{ origin, "content-type": "application/json" },
        "X-Ducky-Token": token,
      },
      body: JSON.stringify(body),
    });
  const stars = routes.find(
    (r) => r.path === "/api/stars" && r.method === "POST",
  )!;
  const { answer } = stars;
  const saved = { status: 200, body: {} };
  for (const [status, next] of [
    [200, async () => saved],
    [409, async () => ({ status: 409, body: { error: "No." } })],
    [
      502,
      async () => {
        throw Error("private");
      },
    ],
  ] as const) {
    stars.answer = next;
    const before = Date.now();
    const response = await post("/api/stars", {});
    assert.equal(response.status, status);
    const [run, at] = response.headers.get(header)!.split(" ");
    assert.ok(Number(at) >= before && Number(at) <= Date.now());
    const { refresh } = await (await read()).json();
    assert.equal(refresh.run, run);
    assert.ok(refresh.startedAt >= Number(at));
  }
  stars.answer = answer;
  // No route ran, so nothing can have changed.
  const refused = await post("/api/stars", {}, "wrong");
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get(header), null);
});
