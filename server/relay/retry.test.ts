import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { listen, connected, openWorld, until } from "./dishonest.fixture.ts";
import { createRetry } from "./retry.ts";
import { listenFor, usualTimes } from "./times.ts";
import { NotOpen, openTunnel } from "./tunnel.ts";

test("The waits get longer up to 8 seconds, and start again after one that worked", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const retry = createRetry(usualTimes);
  const between = (most: number) => {
    const wait = retry.next();
    assert.ok(wait >= most * 0.75 && wait <= most, `${wait} for ${most}`);
  };
  [1_000, 2_000, 4_000, 8_000, 8_000].forEach(between);
  // One that ended at once did not work.
  retry.opened();
  t.mock.timers.tick(1_000);
  between(8_000);
  retry.opened();
  t.mock.timers.tick(5_000);
  between(1_000);
});

test("Both sides are back in less than 30 seconds with the usual times", () => {
  const { attempt, look, silent, waits } = usualTimes;
  // A loss that nobody says is seen after the silence and two looks. Then a try can fail,
  // and the next one works.
  const seen = silent + 2 * look;
  assert.ok(seen + waits[0] + attempt < 30_000);
  // A relay that comes back while each side waits the longest, Ducky first.
  assert.ok(2 * (Math.max(...waits) + attempt) < 30_000);
});

test("A silence counts after two looks in a row", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const ear = listenFor(usualTimes);
  // A sleep. What waited arrives after the first look.
  t.mock.timers.tick(3_600_000);
  assert.equal(ear.isLost(), false);
  ear.heard();
  assert.equal(ear.isLost(), false);
  t.mock.timers.tick(10_001);
  assert.equal(ear.isLost(), false);
  assert.equal(ear.isLost(), true);
});

test("Both sides come back after a restart of the relay and a lost network", async (t) => {
  const world = await openWorld(t);
  const { there, found } = await connected(world);
  await world.stopRelay();
  assert.equal(world.ducky().look().state, "away");
  assert.equal(world.ducky().look().reason, "unreachable");
  const { since } = world.ducky().look();
  await wait(200);
  // It says since when, and not when it last tried.
  assert.equal(world.ducky().look().since, since);
  assert.equal(there.me.state().state, "away");
  await world.startRelay();
  await until(() => found.length === 2 && there.connections.length === 2);
  assert.equal(world.ducky().look().state, "ready");
  // Nothing passes any more, and nobody says so.
  world.dishonest.change = () => [];
  world.dishonest.isMute = true;
  await until(() => there.me.state().state === "away");
  await until(() => world.ducky().look().state === "away");
  world.dishonest.change = undefined;
  world.dishonest.isMute = false;
  await until(() => found.length === 3 && there.connections.length === 3);
  assert.equal(there.me.state().state, "ready");
});

test("A computer can try again without the wait, and stops when it closes", async (t) => {
  const world = await openWorld(t, {
    times: { beat: 40, look: 20, silent: 200, waits: [60_000] },
  });
  const saved = await world.pair();
  world.dishonest.take = ({ url = "" }, accept) => {
    if (!url.includes("/call/")) return false;
    accept().terminate();
    return true;
  };
  const there = world.stay(saved);
  await until(() => there.me.state().state === "away");
  world.dishonest.take = undefined;
  there.me.again();
  await until(() => there.connections.length === 1);
  there.me.close();
  assert.equal(await there.connections[0].ended, "closed");
  assert.equal(there.states.at(-1)!.state, "closed");
  there.me.again();
  await wait(100);
  assert.equal(there.connections.length, 1);
});

test("Each failure of the relay has its reason", async (t) => {
  let status = 401;
  const server = createServer((_, response) =>
    response.writeHead(status).end(),
  );
  // Without a listener for it, Node gives such a request to the usual one.
  const url = "http://127.0.0.1:" + (await listen(server));
  t.after(() => server.close());
  const reason = async (to = url) => {
    const { result } = openTunnel({ url: to, path: "/", token: "x" }, 200);
    return result.then(
      () => "none",
      (error) => (error as NotOpen).reason,
    );
  };
  for (const [code, expected] of [
    [401, "refused"],
    [404, "refused"],
    [503, "full"],
    [502, "unreachable"],
    [200, "other"],
  ] as const) {
    status = code;
    assert.equal(await reason(), expected, String(code));
  }
  assert.equal(await reason("http://127.0.0.1:1"), "unreachable");
  const silent = createServer(() => {});
  const port = await listen(silent);
  t.after(() => silent.closeAllConnections());
  t.after(() => silent.close());
  assert.equal(await reason("http://127.0.0.1:" + port), "unreachable");
});
