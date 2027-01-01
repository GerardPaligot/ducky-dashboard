import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { connect, type ConnectionOptions } from "node:tls";
import { folder } from "../../testing/folder.ts";
import { hashOf, paths } from "../../relay/wire.ts";
import {
  callWith,
  connected,
  keepDoor,
  openWorld,
  read,
  until,
} from "./dishonest.fixture.ts";
import { openRelay } from "./index.ts";
import { identityOf, secureAsComputer } from "./secure.ts";

test("A removed computer ends at once and cannot come back", async (t) => {
  const world = await openWorld(t);
  const { saved, there, computer, ducky, found } = await connected(world);
  assert.equal(world.ducky().look().pairings[0].isHere, true);
  world.ducky().remove(saved.id);
  assert.equal(await ducky.ended, "removed");
  assert.ok(ducky.stream.destroyed);
  assert.equal(await computer.ended, "lost");
  assert.deepEqual(world.ducky().look().pairings, []);
  // The relay does not know its door any more.
  await until(() => there.me.state().reason === "refused");
  there.me.close();
  const tryAgain = async () =>
    secureAsComputer(
      await callWith(world, saved.door),
      identityOf("pairing", saved.id),
      saved.secret,
    );
  await assert.rejects(tryAgain, { reason: "refused" });
  // A dishonest one lets it through, and Ducky refuses it itself.
  keepDoor(world, saved.door);
  world.restartDucky();
  await world.ready();
  assert.equal(world.ducky().look().pairings.length, 0);
  await assert.rejects(tryAgain, /did not prove/);
  assert.equal(found.length, 1);
});

test("A removal during the handshake stops the computer", async (t) => {
  const world = await openWorld(t);
  const saved = await world.pair();
  const { found } = world.listen();
  keepDoor(world, saved.door);
  world.ducky().offer("use");
  const change = world.dishonest.change!;
  let isRemoved = false;
  // The message that proves that it has the key begins with this record of TLS. Ducky looked
  // for the key before it.
  const proof = 20;
  world.dishonest.change = (passing) => {
    if (
      passing.side === "call" &&
      passing.toward === "relay" &&
      passing.data[0] === proof
    ) {
      world.ducky().remove(saved.id);
      isRemoved = true;
    }
    return change(passing);
  };
  const raw = await callWith(world, saved.door);
  let isOver = false;
  raw.once("close", () => (isOver = true)).once("end", () => (isOver = true));
  // The computer hears that it is refused only after its own part of the handshake.
  await secureAsComputer(
    raw,
    identityOf("pairing", saved.id),
    saved.secret,
  ).then(
    (socket) => socket.resume(),
    () => {},
  );
  await until(() => isOver, 1_000);
  assert.ok(isRemoved);
  assert.equal(found.length, 0);
  assert.deepEqual(world.ducky().look().pairings, []);
});

test("A removed computer cannot use its old TLS session", async (t) => {
  const world = await openWorld(t);
  const saved = await world.pair();
  const { found } = world.listen();
  const options: ConnectionOptions = {
    ...{ minVersion: "TLSv1.3", maxVersion: "TLSv1.3" },
    ...{ ciphers: "TLS_AES_128_GCM_SHA256", rejectUnauthorized: false },
    checkServerIdentity: () => undefined,
  };
  const first = connect({
    ...options,
    socket: await callWith(world, saved.door),
    pskCallback: () => ({
      psk: Buffer.from(saved.secret, "base64url"),
      identity: identityOf("pairing", saved.id),
    }),
  });
  first.on("error", () => {});
  const session = await new Promise<Buffer>((resolve) =>
    first.once("session", resolve),
  );
  first.resume();
  await until(() => found.length === 1);
  keepDoor(world, saved.door);
  world.ducky().remove(saved.id);
  await wait(50);
  const raw = await callWith(world, saved.door);
  const second = connect({ ...options, socket: raw, session });
  second.on("error", () => {});
  second.resume();
  await new Promise((resolve) =>
    raw.once("close", resolve).once("end", resolve),
  );
  assert.equal(found.length, 1);
});

test("What was written before the loss is not sent again", async (t) => {
  const world = await openWorld(t);
  const { there, computer, ducky, found } = await connected(world);
  computer.stream.write("before");
  await read(ducky.stream, 6);
  world.dishonest.change = ({ data, side }) => (side === "ducky" ? [data] : []);
  computer.stream.write("lost");
  ducky.stream.write("lost too");
  await wait(20);
  world.dishonest.cut();
  await Promise.all([computer.ended, ducky.ended]);
  world.dishonest.change = undefined;
  await until(() => found.length === 2 && there.connections.length === 2);
  found[1].stream.write("new for the computer");
  there.connections[1].stream.write("new for Ducky");
  const news = [
    await read(there.connections[1].stream, 20),
    await read(found[1].stream, 13),
  ];
  assert.deepEqual(news.map(String), ["new for the computer", "new for Ducky"]);
});

test("Each kind has its listener, and several computers work together", async (t) => {
  const world = await openWorld(t);
  const uses = world.listen("use");
  assert.throws(() => world.listen("use"));
  const one = await connected(world, "run");
  const other = world.stay(await world.pair("Laptop", "use"));
  await other.next();
  await until(() => uses.found.length === 1);
  assert.equal(one.found.length, 1);
  assert.deepEqual(
    [uses.found[0].pairing.name, one.found[0].pairing.kind],
    ["Laptop", "run"],
  );
  one.computer.stream.write("from run");
  other.connections[0].stream.write("from use");
  assert.equal(String(await read(one.ducky.stream, 8)), "from run");
  assert.equal(String(await read(uses.found[0].stream, 8)), "from use");
  // A new listener gets what is already there.
  one.stop();
  assert.equal(world.listen("run").found.length, 1);
});

test("One computer that uses Ducky and runs agents keeps the pairing that is left", async (t) => {
  const world = await openWorld(t);
  const uses = world.listen("use");
  const run = await connected(world, "run");
  const use = world.stay(await world.pair("Studio", "use"));
  await use.next();
  await until(() => uses.found.length === 1);
  assert.equal(world.ducky().look().pairings.length, 2);
  world.ducky().remove(run.saved.id);
  assert.equal(await run.ducky.ended, "removed");
  const [left, ...others] = world.ducky().look().pairings;
  assert.deepEqual([left.kind, left.isHere, others], ["use", true, []]);
  use.connections[0].stream.write("still here");
  assert.equal(String(await read(uses.found[0].stream, 10)), "still here");
});

test("A new connection of a pairing takes the place of the older one", async (t) => {
  const world = await openWorld(t);
  const { saved, ducky, found } = await connected(world);
  const raw = await callWith(world, saved.door);
  await secureAsComputer(raw, identityOf("pairing", saved.id), saved.secret);
  assert.equal(await ducky.ended, "replaced");
  await until(() => found.length >= 2);
  assert.equal(world.ducky().look().pairings.length, 1);
});

test("Ducky checks 8 calls at the same time at most", async (t) => {
  const world = await openWorld(t, { times: { check: 300 } });
  const answers: string[] = [];
  world.dishonest.take = ({ url = "" }, accept) => {
    if (!url.startsWith(paths.answer)) return false;
    answers.push(url);
    accept();
    return true;
  };
  // The relay invents calls.
  world.dishonest.tell = Array.from({ length: 50 }, (_, i) =>
    JSON.stringify({ call: String(i).padStart(22, "0") }),
  );
  world.dishonest.cut();
  await until(() => answers.length >= 8);
  await wait(100);
  assert.equal(answers.length, 8);
});

test("The key of one relay is not that of another, and the saved one stays here", async (t) => {
  const world = await openWorld(t);
  const { key } = JSON.parse(
    readFileSync(world.dbPath.replace(".sqlite", "-relay.json"), "utf8"),
  ).relay;
  const shown = () =>
    world.dishonest.headers
      .filter((h) => h.startsWith(paths.ducky))
      .map((h) => /Bearer ([\w-]+)/.exec(h)![1])
      .at(-1)!;
  const first = shown();
  assert.equal(hashOf(first), world.address);
  assert.notEqual(first, key);
  // The same place under another address is another relay, which knows only the first key.
  world.ducky().use(world.dishonest.origin.replace("127.0.0.1", "localhost"));
  await until(() => world.ducky().look().reason === "refused");
  assert.notEqual(shown(), first);
  assert.ok(!world.dishonest.headers.join().includes(key));
});

test("A computer whose key is being checked stops with its relay", async (t) => {
  for (const url of [null, "http://127.0.0.1:1"]) {
    const world = await openWorld(t);
    const saved = await world.pair();
    const { found } = world.listen();
    let isStopped = false;
    // The message that proves that the computer has the key begins with this record of TLS.
    // It passes, and the relay hears later that Ducky left.
    world.dishonest.change = ({ data, side, toward }) => {
      if (side === "call" && toward === "relay" && data[0] === 20) {
        world.ducky().use(url);
        isStopped = true;
      }
      return [data];
    };
    const there = world.stay(saved);
    await until(() => isStopped);
    await wait(200);
    assert.deepEqual(found, []);
    assert.equal(world.ducky().look().pairings[0].isHere, false);
    there.me.close();
  }
});

test("Without an address, Ducky opens no connection", async (t) => {
  const world = await openWorld(t);
  const { computer, ducky } = await connected(world);
  world.ducky().use(null);
  assert.equal(await ducky.ended, "closed");
  assert.equal(await computer.ended, "lost");
  const { url, state, pairings } = world.ducky().look();
  assert.deepEqual([url, state, pairings.length], [undefined, "off", 1]);
  const before = world.dishonest.headers.filter((h) =>
    h.startsWith(paths.ducky),
  ).length;
  world.restartDucky();
  await wait(100);
  const after = world.dishonest.headers.filter((h) =>
    h.startsWith(paths.ducky),
  ).length;
  assert.equal(after, before);
  assert.throws(() => world.ducky().offer("use"), /Choose a relay/);
});

test("The file is private, and one that cannot be read stops only the relay", async (t) => {
  const world = await openWorld(t);
  const saved = await world.pair();
  const file = world.dbPath.replace(".sqlite", "-relay.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(readFileSync(file, "utf8").includes(saved.secret));
  for (const text of ["{", '{"relay":{"key":"short"}}']) {
    writeFileSync(file, text);
    world.restartDucky();
    const ducky = world.ducky();
    assert.equal(ducky.look().state, "unreadable");
    for (const change of [
      () => ducky.use("https://relay.example.com"),
      () => ducky.offer("use"),
      () => ducky.remove(saved.id),
    ])
      assert.throws(change, /cannot read its file/);
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("A removal counts also when the disk refuses it", async (t) => {
  const at = folder("relay-full");
  const world = await openWorld(t, { dbPath: join(at, "projects.sqlite") });
  const { saved, ducky } = await connected(world);
  await until(() => !!world.ducky().look().pairings[0].lastAt);
  chmodSync(dirname(world.dbPath), 0o500);
  assert.throws(() => world.ducky().remove(saved.id), {
    status: 500,
    message: /^This computer is refused now, but Ducky could not save it/,
  });
  assert.equal(await ducky.ended, "removed");
  // It is still in the list, so the owner can remove it again.
  assert.equal(world.ducky().look().pairings.length, 1);
  await assert.rejects(world.pair());
  chmodSync(at, 0o700);
  world.ducky().remove(saved.id);
  assert.deepEqual(world.ducky().look().pairings, []);
  world.restartDucky();
  assert.deepEqual(world.ducky().look().pairings, []);
});

test("The notes and the last time say nothing private", async (t) => {
  const world = await openWorld(t);
  const { saved, there } = await connected(world);
  const { lastAt } = world.ducky().look().pairings[0];
  assert.ok(lastAt);
  await wait(5);
  there.me.close();
  await until(() => !world.ducky().look().pairings[0].isHere);
  assert.ok(world.ducky().look().pairings[0].lastAt! > lastAt);
  await world.stopRelay();
  await until(() => world.notes.length >= 2);
  const all = world.notes.join("\n");
  assert.match(all, /^The relay answers\.$/m);
  for (const text of ["Studio", saved.id, world.address, "127.0.0.1"])
    assert.ok(!all.includes(text));
});

test("Without a database, everything stays in memory", () => {
  const relay = openRelay({ note: () => {} });
  assert.equal(relay.look().state, "off");
  const allowAt = (url: string) => {
    relay.use(url);
    return relay.look().allow;
  };
  assert.equal(relay.look().allow, "");
  const one = allowAt("http://127.0.0.1:1");
  assert.match(one, /^RELAY_ALLOW=[\w-]{43}$/);
  assert.notEqual(allowAt("http://127.0.0.1:2"), one);
  assert.equal(allowAt("http://127.0.0.1:1"), one);
  relay.close();
});
