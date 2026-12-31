import "../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, type AddressInfo, type Socket } from "node:net";
import { after, test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocket } from "ws";
import { createRelay, type Times } from "./relay.ts";
import { readSettings } from "./settings.ts";
import { hashOf, messageLimit, paths, random } from "./wire.ts";

const long = () => random(32);
const short = () => random(16);

// Everything that a relay of this file wrote, and all that must not be in it.
const log: string[] = [];
const hidden = new Set<string>(["127.0.0.1", "Studio", "Bearer"]);

async function start(
  t: TestContext,
  env: Record<string, string> = {},
  times: Partial<Times> = {},
) {
  const key = long();
  const other = long();
  const address = hashOf(key);
  for (const text of [key, other, address, hashOf(other)]) hidden.add(text);
  const settings = readSettings({
    RELAY_ALLOW: `${address}, ${hashOf(other)}`,
    ...env,
  });
  const relay = createRelay(settings, (line) => void log.push(line), {
    ...{ look: 50, log: 20 },
    ...times,
  });
  const sockets: Socket[] = [];
  relay.server.on("connection", (socket) => void sockets.push(socket));
  relay.server.listen(0, "127.0.0.1");
  await once(relay.server, "listening");
  t.after(() => relay.close());
  const { port } = relay.server.address() as AddressInfo;
  // The WebSocket, or the status of the refusal.
  const ask = (path: string, token?: string) =>
    new Promise<WebSocket | number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
        perMessageDeflate: false,
        headers: token ? { authorization: "Bearer " + token } : {},
      });
      ws.on("open", () => resolve(ws));
      ws.on("unexpected-response", (request, response) => {
        resolve(response.statusCode!);
        request.destroy();
      });
      ws.on("error", reject);
      t.after(() => ws.terminate());
    });
  const open = async (path: string, token: string) => {
    const ws = await ask(path, token);
    assert.ok(ws instanceof WebSocket, `${path.slice(0, 9)} got ${ws}`);
    ws.on("error", () => {});
    return ws;
  };
  async function ducky(with_ = key) {
    const ws = await open(paths.ducky, with_);
    const calls: string[] = [];
    const waiting: ((id: string) => void)[] = [];
    ws.on("message", (data) => {
      const { call } = JSON.parse(String(data));
      hidden.add(call);
      const next = waiting.shift();
      if (next) next(call);
      else calls.push(call);
    });
    return {
      ws,
      call: () =>
        calls.length
          ? Promise.resolve(calls.shift()!)
          : new Promise<string>((resolve) => waiting.push(resolve)),
      answer: (id: string) => open(paths.answer + id, with_),
      async doors(...doors: string[]) {
        doors.forEach((door) => hidden.add(door).add(hashOf(door)));
        ws.send(JSON.stringify({ doors: doors.map(hashOf) }));
        // The relay read it before it answers this.
        ws.ping();
        await once(ws, "pong");
      },
    };
  }
  const call = (door: string) => open(paths.call + address, door);
  // Both sides of a new call.
  async function pair(d: Awaited<ReturnType<typeof ducky>>, door: string) {
    const [caller, id] = await Promise.all([call(door), d.call()]);
    return { caller, answer: await d.answer(id), id };
  }
  return { ask, address, call, ducky, key, other, pair, port, relay, sockets };
}

const text = async (ws: WebSocket) => {
  const [data, isBinary] = await once(ws, "message");
  assert.equal(isBinary, true);
  return String(data);
};
const closed = (ws: WebSocket) =>
  ws.readyState === WebSocket.CLOSED ? undefined : once(ws, "close");

test("Only a known key opens the relay, and a wrong call says nothing", async (t) => {
  const r = await start(t);
  const door = short();
  for (const key of [undefined, "x", long(), r.address]) {
    assert.equal(await r.ask(paths.ducky, key), 401);
    assert.equal(await r.ask(paths.answer + short(), key), 401);
  }
  // The Ducky is not there.
  assert.equal(await r.ask(paths.call + r.address, door), 404);
  const d = await r.ducky();
  await d.doors(door);
  const raw = (path: string, token: string) =>
    new Promise<string>((resolve) => {
      let got = "";
      const socket = connect(r.port, "127.0.0.1");
      socket.setEncoding("utf8").on("data", (part) => (got += part));
      socket.on("close", () => resolve(got));
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: relay\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nAuthorization: Bearer ${token}\r\n\r\n`,
      );
    });
  const answers = await Promise.all([
    raw(paths.call + hashOf("unknown"), door),
    raw(paths.call + hashOf(r.other), door),
    raw(paths.call + r.address, short()),
    raw(paths.call + r.address, "x".repeat(300)),
  ]);
  assert.match(answers[0], /^HTTP\/1\.1 404 /);
  assert.equal(new Set(answers).size, 1);
  const { caller, answer, id } = await r.pair(d, door);
  // Another Ducky cannot take a call, and nobody can answer it twice.
  assert.equal(await r.ask(paths.answer + id, r.other), 404);
  assert.equal(await r.ask(paths.answer + id, r.key), 404);
  caller.send(Buffer.from("content to Ducky"));
  assert.equal(await text(answer), "content to Ducky");
  answer.send(Buffer.from("content from Ducky"));
  assert.equal(await text(caller), "content from Ducky");
  hidden.add("content");
  // What waits arrives before the end.
  answer.send(Buffer.from("last"));
  answer.close();
  assert.equal(await text(caller), "last");
  await closed(caller);
});

test("Every other request gets 404 without a body", async (t) => {
  const r = await start(t);
  const origin = "http://127.0.0.1:" + r.port;
  for (const [path, method] of [
    ["/", "GET"],
    [paths.ducky, "GET"],
    ["/index.html", "POST"],
  ]) {
    const answer = await fetch(origin + path, { method });
    assert.equal(answer.status, 404);
    assert.equal(await answer.text(), "");
  }
  assert.equal(await r.ask("/", r.key), 404);
  assert.equal(await r.ask(paths.ducky + "?a", r.key), 404);
});

test("A full relay refuses a call, and an allowed Ducky still connects", async (t) => {
  // Two Duckys keep one place each, so one call fits.
  const r = await start(t, { RELAY_CONNECTIONS: "5" });
  const d = await r.ducky();
  const [one, two] = [short(), short()];
  await d.doors(one, two);
  const first = await r.pair(d, one);
  assert.equal(await r.ask(paths.call + r.address, two), 503);
  const other = await r.ducky(r.other);
  assert.equal(other.ws.readyState, WebSocket.OPEN);
  first.caller.close();
  await closed(first.answer);
  await r.pair(d, two);
});

test("Connections that ask nothing have a limit too", async (t) => {
  const r = await start(t, { RELAY_CONNECTIONS: "4" });
  let dropped = 0;
  r.relay.server.on("drop", () => dropped++);
  const { port } = r.relay.server.address() as AddressInfo;
  const all = Array.from({ length: 105 }, () => connect(port, "127.0.0.1"));
  t.after(() => all.forEach((socket) => socket.destroy()));
  for (const socket of all) socket.on("error", () => {});
  const end = Date.now() + 5_000;
  while (r.sockets.length + dropped < all.length && Date.now() < end)
    await wait(10);
  // 4, and 100 more for those that are refused.
  assert.equal(dropped, 1);
  assert.equal(r.sockets.length, 104);
});

test("Each Ducky has its own limit of calls", async (t) => {
  const r = await start(t, { RELAY_CALLS: "1" });
  const d = await r.ducky();
  const [one, two] = [short(), short()];
  await d.doors(one, two);
  await r.pair(d, one);
  assert.equal(await r.ask(paths.call + r.address, two), 503);
  const o = await r.ducky(r.other);
  await o.doors(two);
  const [caller] = await Promise.all([
    r.ask(paths.call + hashOf(r.other), two),
    o.call(),
  ]);
  assert.ok(caller instanceof WebSocket);
});

test("At most 8 calls wait, and one without an answer ends", async (t) => {
  const r = await start(t, {}, { answer: 300 });
  const d = await r.ducky();
  const doors = Array.from({ length: 9 }, short);
  await d.doors(...doors);
  const calls = await Promise.all(doors.slice(0, 8).map(r.call));
  assert.equal(await r.ask(paths.call + r.address, doors[8]), 503);
  await Promise.all(calls.map(closed));
  await r.call(doors[8]);
});

test("A third call with one door ends the oldest", async (t) => {
  // Also when nothing else fits.
  const r = await start(t, { RELAY_CALLS: "2" });
  const d = await r.ducky();
  const door = short();
  await d.doors(door);
  const first = await r.pair(d, door);
  const second = await r.pair(d, door);
  const third = await r.pair(d, door);
  await Promise.all([closed(first.caller), closed(first.answer)]);
  second.caller.send(Buffer.from("b"));
  assert.equal(await text(second.answer), "b");
  third.caller.send(Buffer.from("c"));
  assert.equal(await text(third.answer), "c");
});

test("A door that is gone and a Ducky that comes again end their calls", async (t) => {
  const r = await start(t);
  const d = await r.ducky();
  const [one, two] = [short(), short()];
  await d.doors(one, two);
  const first = await r.pair(d, one);
  const second = await r.pair(d, two);
  await d.doors(two);
  await Promise.all([closed(first.caller), closed(first.answer)]);
  assert.equal(await r.ask(paths.call + r.address, one), 404);
  assert.equal(second.caller.readyState, WebSocket.OPEN);
  await r.ducky();
  await Promise.all([d.ws, second.caller, second.answer].map(closed));
});

test("A connection that says nothing ends, and one with pings stays", async (t) => {
  const r = await start(t, {}, { silent: 400 });
  const quiet = await r.ducky();
  const other = await r.ducky(r.other);
  const pings = setInterval(() => other.ws.ping(), 50);
  t.after(() => clearInterval(pings));
  await closed(quiet.ws);
  assert.equal(other.ws.readyState, WebSocket.OPEN);
});

test("What is not a message of Ducky ends its connection", async (t) => {
  const r = await start(t);
  const wrong = [
    "{",
    '{"doors":"x"}',
    '{"doors":["x"]}',
    JSON.stringify({ doors: Array(65).fill(hashOf("a")) }),
    Buffer.from('{"doors":[]}'),
  ];
  for (const message of wrong) {
    const d = await r.ducky();
    d.ws.send(message);
    await closed(d.ws);
  }
});

test("A message that is too big ends only its connection", async (t) => {
  const r = await start(t);
  const d = await r.ducky();
  const [one, two] = [short(), short()];
  await d.doors(one, two);
  const first = await r.pair(d, one);
  const second = await r.pair(d, two);
  first.caller.send(Buffer.alloc(messageLimit));
  assert.equal((await text(first.answer)).length, messageLimit);
  first.caller.send(Buffer.alloc(messageLimit + 1));
  await Promise.all([closed(first.caller), closed(first.answer)]);
  second.caller.send(Buffer.from("still there"));
  assert.equal(await text(second.answer), "still there");
});

test("One that does not read and one that sends all it can stop nobody", async (t) => {
  const limit = 262_144;
  const r = await start(
    t,
    {
      RELAY_WAITING_BYTES: String(limit),
      RELAY_BYTES_PER_SECOND: "8388608",
    },
    { stuck: 1_500 },
  );
  const d = await r.ducky();
  const doors = [short(), short(), short()];
  await d.doors(...doors);
  // The raw connections of the relay, in the order of the calls.
  const from = r.sockets.length;
  const slow = await r.pair(d, doors[0]);
  const [slowIn, slowOut] = r.sockets.slice(from);
  const busy = await r.pair(d, doors[1]);
  const [busyIn] = r.sockets.slice(from + 2);
  const third = await r.pair(d, doors[2]);
  slow.answer.pause();
  let isOver = false;
  const flood = (ws: WebSocket) => {
    const more = () => {
      if (!isOver && ws.readyState === WebSocket.OPEN)
        ws.send(Buffer.alloc(messageLimit), () => setImmediate(more));
    };
    for (let i = 0; i < 4; i++) more();
  };
  flood(slow.caller);
  flood(busy.caller);
  third.answer.on("message", (data) => third.answer.send(data));
  // What the relay itself holds: what it read, without what it gave to the system.
  let most = 0;
  let slowest = 0;
  const begin = Date.now();
  while (Date.now() - begin < 1_200) {
    const at = Date.now();
    third.caller.send(Buffer.from("small"));
    await text(third.caller);
    slowest = Math.max(slowest, Date.now() - at);
    const left = slowOut.bytesWritten - slowOut.writableLength;
    most = Math.max(most, slowIn.bytesRead - left);
    await wait(10);
  }
  const passed = busyIn.bytesRead;
  assert.ok(slowest < 1_000, `The third one waited ${slowest} ms.`);
  assert.ok(most > limit / 4, `The slow one was never slow: ${most}.`);
  // One goes above the limit, and up to three are still on their way in when it stops.
  assert.ok(most <= limit + 4 * messageLimit, `It holds ${most} bytes.`);
  // Two seconds at most began, and what the system read before the pause.
  assert.ok(passed < 3 * 8_388_608, `The busy one sent ${passed} bytes.`);
  await Promise.all([closed(slow.caller)]);
  isOver = true;
  assert.equal(third.caller.readyState, WebSocket.OPEN);
});

test("The settings say which variable is wrong, and never its value", () => {
  const allow = hashOf("a");
  assert.equal(readSettings({ RELAY_ALLOW: allow }).connections, 200);
  for (const [name, value] of [
    ["RELAY_ALLOW", ""],
    ["RELAY_ALLOW", "secret-value"],
    ["RELAY_PORT", "secret-value"],
    ["RELAY_PORT", "65536"],
    ["RELAY_CONNECTIONS", "2"],
    ["RELAY_WAITING_BYTES", "10"],
    ["RELAY_CALLS", "0"],
    ["RELAY_BYTES_PER_SECOND", "-1"],
  ])
    assert.throws(
      () => readSettings({ RELAY_ALLOW: allow, [name]: value }),
      ({ message }: Error) =>
        message.startsWith(name) && !message.includes("secret-value"),
    );
});

// Last, because it reads what the relays of the tests above wrote.
after(() => {
  const all = log.join("\n");
  assert.match(all, /^connections \d+ · calls \d+ · refused \d+ · full \d+/m);
  for (const name of ["full", "slow", "too big"])
    assert.ok(RegExp(name + " [1-9]").test(all), name);
  assert.ok(hidden.size > 50);
  for (const text of hidden) assert.ok(!all.includes(text), text);
  // Only names, numbers and codes.
  for (const line of log) assert.match(line, /^(([a-zA-Z_ ]+) \d+( · |$))+$/);
});
