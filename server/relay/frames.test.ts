import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { duplexPair } from "node:stream";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { connected, openWorld, read, until } from "./dishonest.fixture.ts";
import { framesOf } from "./frames.ts";

test("Bytes arrive in order in both directions, also many of them", async (t) => {
  const { computer, ducky } = await connected(await openWorld(t));
  const large = Buffer.alloc(3_000_000, "0123456789");
  computer.stream.write("question");
  assert.equal(String(await read(ducky.stream, 8)), "question");
  ducky.stream.write("a");
  ducky.stream.write(large);
  const got = await read(computer.stream, large.length + 1);
  assert.ok(got.equals(Buffer.concat([Buffer.from("a"), large])));
});

test("Only an end on purpose is closed, and what was written arrives before", async (t) => {
  const { computer, ducky } = await connected(await openWorld(t));
  computer.stream.write("last");
  computer.end();
  assert.equal(await computer.ended, "closed");
  assert.equal(await ducky.ended, "closed");
  assert.equal(String(await read(ducky.stream, 100)), "last");
});

test("A relay that cuts without the end is lost, not closed", async (t) => {
  const world = await openWorld(t);
  // Once with an end of the relay that looks clean, once without one.
  for (const how of ["close", "terminate"] as const) {
    const { computer, ducky, there, stop } = await connected(world);
    if (how === "terminate") world.dishonest.cut();
    else await world.stopRelay();
    assert.equal(await computer.ended, "lost");
    assert.equal(await ducky.ended, "lost");
    assert.ok(computer.stream.destroyed && ducky.stream.destroyed);
    there.me.close();
    stop();
    if (how === "close") await world.startRelay();
    else await until(() => world.ducky().look().state !== "ready");
    await world.ready();
  }
});

test("A relay that holds the messages is lost after the silence", async (t) => {
  const world = await openWorld(t);
  const { computer, ducky } = await connected(world);
  let isHeld = true;
  const release: (() => void)[] = [];
  world.dishonest.change = async ({ data, side }) => {
    if (isHeld && side !== "ducky")
      await new Promise<void>((resolve) => release.push(resolve));
    return [data];
  };
  computer.stream.write("held");
  const from = Date.now();
  assert.equal(await ducky.ended, "lost");
  assert.equal(await computer.ended, "lost");
  assert.ok(Date.now() - from >= 150);
  assert.equal(ducky.stream.read(), null);
  isHeld = false;
  release.forEach((go) => go());
});

test("A relay that delays the messages less changes nothing", async (t) => {
  const world = await openWorld(t);
  const { computer, ducky } = await connected(world);
  world.dishonest.change = async ({ data }) => {
    await wait(60);
    return [data];
  };
  for (const text of ["a", "b", "c", "d"]) computer.stream.write(text);
  assert.equal(String(await read(ducky.stream, 4)), "abcd");
});

test("A reader that is slow is not lost, and gets everything", async (t) => {
  const { computer, ducky } = await connected(await openWorld(t));
  const large = Buffer.alloc(4_000_000, "x");
  computer.stream.write(large);
  // Longer than the silence that ends a connection.
  await wait(500);
  assert.equal((await read(ducky.stream, large.length)).length, large.length);
});

test("A frame that is too long ends the connection", async () => {
  const times = { beat: 1000, look: 1000, silent: 1000, goodbye: 100 };
  const [inside, other] = duplexPair();
  const [raw] = duplexPair();
  const { ended, stream } = framesOf(inside, raw, times);
  other.write(Buffer.from([0, 1, 0, 1, 0]));
  assert.equal(await ended, "lost");
  assert.ok(stream.destroyed);
});

test("An empty text is written too, and the next one after it", async () => {
  const times = { beat: 1000, look: 1000, silent: 1000, goodbye: 100 };
  const [inside, other] = duplexPair();
  const [raw] = duplexPair();
  const { cut, stream } = framesOf(inside, raw, times);
  let isWritten = false;
  stream.write("", () => (isWritten = true));
  stream.write("a");
  await until(() => isWritten);
  assert.equal((await read(other, 5)).toString("hex"), "0000000161");
  cut("closed");
});
