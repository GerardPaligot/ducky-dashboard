import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { hashOf, paths, random } from "../../relay/wire.ts";
import { leadWorld } from "../roadmaps.fixture.ts";
import { createDucky } from "../server.ts";
import { fakeServices } from "../services.fixture.ts";
import { type Services } from "../services.ts";
import { callWith, openWorld } from "./dishonest.fixture.ts";
import { identityOf, secureAsComputer } from "./secure.ts";

const publicOrigin = "https://ducky.example.com";

type Headers = Record<string, string>;

async function open(t: TestContext, services: Services) {
  const { local, remote } = createDucky(services, publicOrigin);
  const ports = [local, remote!].map((server) => {
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    return once(server, "listening").then(
      () => (server.address() as AddressInfo).port,
    );
  });
  const [port, remotePort] = await Promise.all(ports);
  const origin = "http://127.0.0.1:" + port;
  const send = (
    to: { port: number; host: string },
    path: string,
    body: unknown,
    headers: Headers,
  ) =>
    new Promise<{ status: number; body: any; cookie?: string }>(
      (resolve, reject) => {
        const sent = request({
          ...{ host: "127.0.0.1", port: to.port, path },
          method: body === undefined ? "GET" : "POST",
          headers: {
            host: to.host,
            ...(body !== undefined && { "content-type": "application/json" }),
            ...headers,
          },
        });
        sent.on("error", reject);
        sent.on("response", async (response) => {
          let text = "";
          for await (const part of response) text += part;
          resolve({
            ...{ status: response.statusCode!, body: JSON.parse(text) },
            cookie: response.headers["set-cookie"]?.[0].split(";")[0],
          });
        });
        sent.end(body === undefined ? undefined : JSON.stringify(body));
      },
    );
  const ask = (path: string, body?: unknown, headers: Headers = {}) =>
    send({ port, host: "127.0.0.1:" + port }, path, body, headers);
  const { csrf } = (await ask("/api/relay")).body;
  const page = { origin, "x-ducky-token": csrf as string };
  return {
    ...{ ask, page },
    phone: (path: string, body: unknown, headers: Headers = {}) =>
      send({ port: remotePort, host: new URL(publicOrigin).host }, path, body, {
        origin: publicOrigin,
        "x-ducky-token": csrf,
        ...headers,
      }),
  };
}

const requests = (id: string): [string, unknown][] => [
  ["/api/relay", undefined],
  ["/api/relay", { url: null }],
  ["/api/relay/link", { kind: "run" }],
  ["/api/relay/remove", { id }],
];

test("No key of a bot and no phone manages the relay", async (t) => {
  const l = await leadWorld(t);
  const world = await openWorld(t);
  const saved = await world.pair();
  const relay = world.ducky();
  const services = { ...l.w.services, relay };
  const { ask, page, phone } = await open(t, services);
  // It is a real one.
  const lead = await ask("/api/lead", undefined, {
    authorization: "Bearer " + l.key,
  });
  assert.equal(lead.status, 200);
  const before = relay.look();
  for (const key of [l.key, random(32)])
    for (const more of [{}, page])
      for (const [path, body] of requests(saved.id)) {
        const headers = { ...more, authorization: "Bearer " + key };
        const { status } = await ask(path, body, headers);
        assert.equal(status, 403, path);
      }
  const { key } = (await ask("/api/devices/key", {}, page)).body;
  const { cookie } = await phone("/api/pair", { key });
  for (const [path, body] of requests(saved.id)) {
    const answer = await phone(path, body, { cookie: cookie! });
    assert.equal(answer.status, 403, path);
    assert.equal(answer.body.error, "Manage the relay on your Mac.");
  }
  assert.deepEqual(relay.look(), before);
  // It is no key for the relay, and no secret for the connection inside.
  await assert.rejects(callWith(world, l.key.slice(0, 22)), {
    reason: "refused",
  });
  const ws = new WebSocket(
    world.dishonest.origin.replace("http", "ws") + paths.ducky,
    { headers: { authorization: "Bearer " + l.key } },
  );
  const [, response] = await once(ws, "unexpected-response");
  assert.equal(response.statusCode, 401);
  ws.on("error", () => {}).terminate();
  await assert.rejects(
    secureAsComputer(
      await callWith(world, saved.door),
      identityOf("pairing", saved.id),
      l.key,
    ),
  );
});

test("The page chooses a relay, pairs a computer and removes it", async (t) => {
  const world = await openWorld(t);
  const { ask, page } = await open(t, {
    ...fakeServices,
    relay: world.ducky(),
  });
  const look = async () => (await ask("/api/relay")).body;
  assert.equal((await look()).url, world.dishonest.origin);
  assert.equal((await look()).allow, "RELAY_ALLOW=" + world.address);
  for (const url of [
    ...["http://relay.example.com", "https://relay.example.com/a", "x", ""],
    ...["https://me@relay.example.com", "wss://relay.example.com", 1],
  ])
    assert.equal((await ask("/api/relay", { url }, page)).status, 400);
  assert.equal(
    (await ask("/api/relay/link", { kind: "all" }, page)).status,
    400,
  );
  const link = await ask("/api/relay/link", { kind: "run" }, page);
  assert.match(link.body.link, /^ducky:/);
  const saved = await world.pair();
  const [pairing] = (await look()).pairings;
  assert.deepEqual([pairing.id, pairing.name], [saved.id, "Studio"]);
  // What the page gets has no secret and no key.
  const text = JSON.stringify(await look());
  assert.ok(!text.includes(saved.secret) && !text.includes(hashOf(saved.door)));
  const removed = await ask("/api/relay/remove", { id: saved.id }, page);
  assert.equal(removed.status, 200);
  assert.deepEqual((await look()).pairings, []);
  assert.equal((await ask("/api/relay", { url: null }, page)).status, 200);
  assert.equal((await look()).state, "off");
  const none = await ask("/api/relay/link", { kind: "run" }, page);
  assert.equal(none.status, 409);
  assert.equal(none.body.error, "Choose a relay in Settings first.");
});

test("Without the part for the relay, it is off", async (t) => {
  const { ask, page } = await open(t, fakeServices);
  assert.equal((await ask("/api/relay")).body.state, "off");
  for (const [path, body] of requests("a".repeat(22)).slice(1))
    assert.equal((await ask(path, body, page)).status, 409);
});
