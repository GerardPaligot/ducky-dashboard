import "../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDashboard } from "../command/dashboard/serve.ts";
import { beside } from "../command/doors.ts";
import { leadWorld } from "../server/roadmaps.fixture.ts";
import { leadPath } from "../shared/chat.ts";
import { folder } from "../testing/folder.ts";

const publicOrigin = "https://ducky.example.com";

// Each socket of the service says its name, and what it got.
async function open(t: TestContext) {
  const doors = beside(join(folder("d"), "any"));
  const seen: { door: string; headers: IncomingHttpHeaders }[] = [];
  for (const [door, path] of Object.entries(doors)) {
    const server = createServer((req, res) => {
      seen.push({ door, headers: req.headers });
      res.end("{}");
    }).listen(path);
    t.after(() => (server.closeAllConnections(), server.close()));
    await once(server, "listening");
  }
  const { local, remote, token } = createDashboard({
    ...{ publicOrigin, socket: doors.dashboard, isOwn: async () => true },
    // No page call has this address.
    find: () => undefined,
  });
  const ports: number[] = [];
  for (const server of [local, remote!]) {
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    ports.push((server.address() as AddressInfo).port);
  }
  const ask = async (headers: Record<string, string>, isRemote = false) => {
    const sent = request({
      ...{ host: "127.0.0.1", port: ports[Number(isRemote)], agent: false },
      ...{ path: "/api/check", headers },
    }).end();
    const [response] = await once(sent, "response");
    response.resume();
    return response.statusCode as number;
  };
  return { ask, host: "127.0.0.1:" + ports[0], seen, token };
}

const authorization = "Bearer " + "k".repeat(43);

test("An agent with curl and its key reaches the service, with these headers only", async (t) => {
  const { ask, host, seen, token } = await open(t);
  const own = {
    ...{ host, authorization, "x-ducky-command": "3" },
    ...{ "x-ducky-caller": "paseo:one", "x-ducky-action": "ask" },
  };
  const more = {
    ...{ "x-ducky-from": "mac", "x-ducky-device": "a", accept: "*/*" },
    ...{ "x-ducky-token": token, "user-agent": "curl" },
  };
  assert.equal(await ask({ ...own, ...more }), 200);
  const [{ door, headers }] = seen;
  const { connection: _, ...said } = headers;
  assert.deepEqual([door, said], ["command", own]);
});

test("A browser, another name and the port of the paired devices never pass a key", async (t) => {
  const { ask, host, seen, token } = await open(t);
  const own = { host, authorization };
  for (const headers of [
    { ...own, cookie: "__Host-ducky=a" },
    { ...own, origin: "http://" + host },
    { ...own, origin: "https://evil.example" },
    { ...own, "sec-fetch-site": "none" },
    { ...own, host: "evil.example" },
    { ...own, authorization: "Basic a" },
  ] as Record<string, string>[])
    assert.equal(
      await ask({ ...headers, "x-ducky-token": token }),
      403,
      JSON.stringify(headers),
    );
  const away = { ...own, host: new URL(publicOrigin).host };
  assert.equal(await ask(away, true), 403);
  assert.deepEqual(seen, []);
});

test("A key through the page opens its own address, and nothing for the owner", async (t) => {
  const l = await leadWorld(t);
  const ask = async (path: string, key: string, body?: string) => {
    const { status } = await fetch(l.w.page().origin + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body,
    });
    return status;
  };
  assert.equal(await ask(leadPath, l.key), 200);
  assert.equal(await ask(leadPath, "false"), 401);
  for (const key of [l.key, "false"]) {
    assert.equal(await ask("/api/stars", key, "{}"), 403);
    assert.equal(await ask("/api/devices", key), 403);
    assert.equal(await ask("/api/snapshot", key), 403);
  }
});
