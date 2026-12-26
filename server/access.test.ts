import "../testing/setup.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import { instructionLimit, promptLimit } from "../shared/schema/launch.ts";
import { admit } from "./access.ts";
import { ok, type Route } from "./route.ts";
import { createDucky } from "./server.ts";

const publicOrigin = "https://ducky.example.com";
const { host: publicHost } = new URL(publicOrigin);

type Asked = Pick<Route, "method" | "path">;

const pairing = "/api/pair";
const isChange = (r: Asked) => r.method === "POST";
const managesDevices = (r: Asked) => /^\/api\/devices(\/|$)/.test(r.path);
// These are about the device that asks, so this Mac has no such route.
const onlyDevices = [pairing, "/api/notifications"];
const name = (r: Asked) => r.method + " " + r.path;

// An address that the route accepts.
const sample = (path: string) =>
  path.replace(":id", crypto.randomUUID()).replace(/:\w+/, "123");

type Answer = { status: number; error?: string; cookie?: string };

async function start(t: TestContext) {
  const { local, remote, routes } = createDucky(
    {
      ...fakeServices,
      readSources: async () => ({ tasks: [], prs: [], issues: [], errors: {} }),
    },
    publicOrigin,
  );
  const listen = async (server: Server) => {
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    return address.port;
  };
  const ports = { mac: await listen(local), device: await listen(remote!) };
  const hosts = { mac: "127.0.0.1:" + ports.mac, device: publicHost };
  const origins = { mac: "http://" + hosts.mac, device: publicOrigin };
  const send = (
    from: "mac" | "device",
    { method, path }: Asked,
    headers: Record<string, string | undefined> = {},
    body = "{}",
  ) =>
    new Promise<Answer>((resolve, reject) => {
      const all = {
        host: hosts[from],
        ...(method === "POST" && {
          origin: origins[from],
          "content-type": "application/json",
        }),
        ...headers,
      };
      const sent = request({
        host: "127.0.0.1",
        port: ports[from],
        path: sample(path),
        method,
        headers: Object.fromEntries(
          Object.entries(all).filter(([, value]) => value !== undefined),
        ),
      });
      sent.on("error", reject);
      sent.on("response", async (response) => {
        let text = "";
        for await (const part of response) text += part;
        resolve({
          status: response.statusCode!,
          error: JSON.parse(text)?.error,
          cookie: response.headers["set-cookie"]?.[0].split(";")[0],
        });
      });
      sent.end(method === "POST" ? body : undefined);
    });
  const page = await fetch(origins.mac + "/api/snapshot");
  const token = { "x-ducky-token": (await page.json()).csrf as string };
  async function pair() {
    const offer = await fetch(origins.mac + "/api/devices/key", {
      method: "POST",
      headers: {
        origin: origins.mac,
        "content-type": "application/json",
        ...token,
      },
      body: "{}",
    });
    const { cookie } = await send(
      "device",
      { method: "POST", path: pairing },
      {},
      JSON.stringify({ key: (await offer.json()).key }),
    );
    assert.ok(cookie);
    return { cookie };
  }
  return { send, token, pair, routes };
}

const macOnly = /on your Mac\.$/;
const noToken = "Refresh the dashboard and try again.";

test("A device that is not paired gets 401 from every route, except pairing", async (t) => {
  const { send, token, routes } = await start(t);
  for (const route of routes) {
    const { status } = await send("device", route, token);
    // The key is wrong.
    assert.equal(status, route.path === pairing ? 403 : 401, name(route));
    const forged = { ...token, cookie: "__Host-ducky=forged" };
    if (route.path !== pairing)
      assert.equal((await send("device", route, forged)).status, 401);
  }
});

test("Only the Mac manages devices", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const headers = { ...token, ...(await pair()) };
  assert.ok(routes.some(managesDevices));
  for (const route of routes) {
    const { status, error } = await send("device", route, headers);
    assert.notEqual(status, 401, name(route));
    if (!managesDevices(route)) continue;
    assert.equal(status, 403, name(route));
    assert.match(error!, macOnly);
    const answer = await send("mac", route, token);
    assert.ok([200, 400].includes(answer.status), name(route));
  }
});

test("A paired device can resume a workflow", async (t) => {
  const { send, token, pair } = await start(t);
  const { status, error } = await send(
    "device",
    { method: "POST", path: "/api/workflows" },
    { ...token, ...(await pair()) },
    JSON.stringify({ type: "resume", id: crypto.randomUUID() }),
  );
  // It was asked for, and there is no such workflow.
  assert.equal(status, 404);
  assert.match(error!, /workflow is no longer available/);
});

test("Every change needs the page token, except pairing", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const cookie = await pair();
  const changes = routes.filter(isChange);
  assert.ok(changes.length > 1);
  for (const route of changes) {
    const wrong = { "x-ducky-token": "wrong" };
    const paired = await send("device", route, cookie);
    if (route.path === pairing) {
      assert.notEqual(paired.error, noToken);
      continue;
    }
    for (const { status, error } of [
      paired,
      await send("device", route, { ...cookie, ...wrong }),
      ...(onlyDevices.includes(route.path)
        ? []
        : [await send("mac", route), await send("mac", route, wrong)]),
    ]) {
      assert.equal(status, 403, name(route));
      if (!macOnly.test(error!)) assert.equal(error, noToken, name(route));
    }
    const allowed = onlyDevices.includes(route.path)
      ? await send("device", route, { ...cookie, ...token })
      : await send("mac", route, token);
    assert.notEqual(allowed.error, noToken, name(route));
  }
});

test("Every route checks the address and the origin, and every change its body", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const headers = { ...token, ...(await pair()) };
  for (const route of routes) {
    const from = onlyDevices.includes(route.path) ? "device" : "mac";
    const status = async (more: Record<string, string>, body?: string) =>
      (await send(from, route, { ...headers, ...more }, body)).status;
    const cross = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" };
    assert.equal(await status(cross), 403, name(route));
    assert.equal(await status({ host: "evil.example" }), 403, name(route));
    assert.equal(
      await status({ origin: "https://evil.example" }),
      403,
      name(route),
    );
    if (route.method !== "POST") continue;
    const { error } = await send(from, route, {
      ...headers,
      origin: undefined,
    });
    assert.equal(error, noToken, name(route));
    assert.equal(await status({ "content-type": "text/plain" }), 415);
    assert.equal(await status({}, '"' + "a".repeat(131_072) + '"'), 413);
    assert.equal(await status({}, "{"), 400);
  }
});

test("A launch can hold the longest prompts of its next steps", async (t) => {
  const { routes, send, token } = await start(t);
  const route = routes.find((r) => r.path === "/api/launch")!;
  const longest = 4 * promptLimit.project + 4 * instructionLimit.project;
  // A line break takes two characters in JSON.
  const body = JSON.stringify("\n".repeat(longest));
  assert.equal((await send("mac", route, token, body)).status, 400);
});

test("Only these routes have rules of their own", async (t) => {
  const { routes } = await start(t);
  assert.deepEqual(
    Object.fromEntries(
      routes.flatMap((r) => (r.access ? [[name(r), r.access.only]] : [])),
    ),
    {
      "GET /api/devices": "mac",
      "POST /api/devices/key": "mac",
      "POST /api/devices/remove": "mac",
      "POST /api/pair": "newcomer",
      "GET /api/notifications": "device",
      "POST /api/notifications": "device",
    },
  );
  assert.equal(new Set(routes.map(name)).size, routes.length);
});

test("A route that says nothing about access gets the strict rules", async (t) => {
  const path = "/sample/:id";
  const routes: Route[] = [
    { method: "GET", path, answer: () => ok() },
    { method: "POST", path, answer: () => ok() },
  ];
  const ask = async (
    asDevice: boolean,
    method: string,
    headers: Record<string, string> = {},
  ) => {
    const server = createServer(async (req, res) => {
      const own = "http://" + req.headers.host;
      const admitted = await admit(req, {
        publicOrigin: asDevice ? own : undefined,
        csrf: "token",
        findDevice: (token) => (token === "paired" ? "phone" : undefined),
        routes,
      });
      res.writeHead("status" in admitted ? admitted.status : 200).end();
    }).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const { status } = await fetch(origin + "/sample/1", {
      method,
      headers: { origin, "content-type": "application/json", ...headers },
      body: method === "POST" ? "{}" : undefined,
    });
    return status;
  };
  const token = { "x-ducky-token": "token" };
  const cookie = { cookie: "__Host-ducky=paired" };
  assert.equal(await ask(true, "GET"), 401);
  assert.equal(await ask(true, "GET", { cookie: "__Host-ducky=other" }), 401);
  assert.equal(await ask(true, "GET", cookie), 200);
  assert.equal(await ask(true, "POST", token), 401);
  assert.equal(await ask(true, "POST", cookie), 403);
  assert.equal(await ask(true, "POST", { ...cookie, ...token }), 200);
  assert.equal(await ask(false, "GET"), 200);
  assert.equal(await ask(false, "POST"), 403);
  assert.equal(await ask(false, "POST", token), 200);
});
