import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type Duplex } from "node:stream";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import {
  connect,
  createServer,
  getCACertificates,
  setDefaultCACertificates,
} from "node:tls";
import { hashOf, paths, random } from "../../relay/wire.ts";
import { join } from "./computer.ts";
import {
  callWith,
  certificate,
  connected,
  openWorld,
  read,
  until,
  type Passing,
} from "./dishonest.fixture.ts";
import { partsOf } from "./link.ts";
import { identityOf, secureAsComputer, secureAsDucky } from "./secure.ts";
import { tunnelOf } from "./tunnel.ts";

const isCall = (request: { url?: string }) =>
  !!request.url?.startsWith(paths.call);

test("The relay finds no text, name, secret or key in what passes", async (t) => {
  const world = await openWorld(t);
  const { address } = world;
  const link = world.link();
  const parts = partsOf(link);
  const saved = await join(link, {
    ...{ name: "Computer of somebody", agree: () => true, save: () => {} },
  });
  const { found } = world.listen();
  const there = world.stay(saved);
  const computer = await there.next();
  await until(() => found.length > 0);
  computer.stream.write("a question of the computer");
  found[0].stream.write("the answer of Ducky");
  await read(computer.stream, 19);
  await read(found[0].stream, 26);
  const { seen, headers } = world.dishonest;
  const all = Buffer.concat([
    ...seen.map(({ data }) => data),
    Buffer.from(headers.join("\n")),
  ]);
  // It does see these.
  assert.ok(all.includes(address) && all.includes(saved.door));
  assert.ok(all.includes(identityOf("pairing", saved.id)));
  for (const text of [
    ...["a question of", "the answer of", "Computer of somebody"],
    ...['"kind"', saved.ducky, saved.secret, parts.secret],
  ])
    assert.ok(!all.includes(text), text);
  for (const secret of [saved.secret, parts.secret])
    assert.ok(!all.includes(Buffer.from(secret, "base64url")));
});

type Change = (data: Buffer, held: Buffer[]) => Buffer[];
const changes: Record<string, Change> = {
  changed(data) {
    data[data.length >> 1] ^= 1;
    return [data];
  },
  repeated: (data) => [data, data],
  swapped(data, held) {
    if (held.length) return [data, held.pop()!];
    held.push(data);
    return [];
  },
  dropped: () => [],
};

test("A message that is changed, repeated, swapped or dropped ends both sides", async (t) => {
  const world = await openWorld(t);
  const saved = await world.pair();
  const there = world.stay(saved);
  const { found } = world.listen();
  await until(() => found.length > 0 && there.connections.length > 0);
  for (const [name, change] of Object.entries(changes))
    for (const side of ["call", "answer"] as const) {
      await until(() => there.me.state().state === "ready");
      const count = found.length;
      const [computer, ducky] = [there.connections.at(-1)!, found.at(-1)!];
      const [from, to] =
        side === "call" ? [computer, ducky] : [ducky, computer];
      const held: Buffer[] = [];
      let left = name === "swapped" ? 2 : 1;
      world.dishonest.change = (passing: Passing) =>
        passing.side === side &&
        passing.toward === "relay" &&
        passing.data.length > 200 &&
        left-- > 0
          ? change(passing.data, held)
          : [passing.data];
      const parts = [1, 2, 3].map(() => randomBytes(300));
      const got: Buffer[] = [];
      to.stream.on("data", (part) => got.push(part));
      for (const part of parts) {
        from.stream.write(part);
        await wait(10);
      }
      const about = `${name}, from the side of the ${side}`;
      assert.equal(await to.ended, "lost", about);
      assert.equal(await from.ended, "lost", about);
      const all = Buffer.concat(got);
      assert.ok(all.length <= 300, about);
      assert.ok(Buffer.concat(parts).subarray(0, all.length).equals(all));
      // Nothing is sent again on the next connection.
      world.dishonest.change = undefined;
      await until(() => found.length > count);
    }
});

test("Without the secret, the relay plays neither Ducky nor a computer", async (t) => {
  const world = await openWorld(t);
  const saved = await world.pair();
  const { found } = world.listen();
  const identity = identityOf("pairing", saved.id);
  const tryAs = async (name: string, secret: string) =>
    secureAsComputer(await callWith(world, saved.door), name, secret);
  // As a computer: a wrong secret, an unknown ID, and the ID of a pairing as a link.
  await assert.rejects(tryAs(identity, random(32)));
  await assert.rejects(tryAs(identity, hashOf(saved.secret)));
  await assert.rejects(tryAs(identityOf("pairing", random(16)), saved.secret));
  await assert.rejects(tryAs(identityOf("link", saved.id), saved.secret));
  // As a computer with a certificate and no key.
  const raw = await callWith(world, saved.door);
  const plain = connect({
    ...{ socket: raw, ...certificate, rejectUnauthorized: false },
  });
  const result = await new Promise((resolve) => {
    plain.on("error", () => resolve("refused"));
    plain.on("secureConnect", () => resolve("accepted"));
  });
  assert.equal(result, "refused");
  // As Ducky.
  world.dishonest.take = (request, accept) => {
    if (!isCall(request)) return false;
    secureAsDucky(tunnelOf(accept()), () => ({ secret: random(32) })).catch(
      () => {},
    );
    return true;
  };
  await assert.rejects(tryAs(identity, saved.secret));
  // A message goes back to its author.
  world.dishonest.take = (request, accept) => {
    if (!isCall(request)) return false;
    const ws = accept();
    ws.on("message", (data) => ws.send(data, { binary: true }));
    return true;
  };
  await assert.rejects(tryAs(identity, saved.secret));
  world.dishonest.take = undefined;
  assert.equal(found.length, 0);
  // The right one still works.
  (await tryAs(identity, saved.secret)).destroy();
});

test("A message that comes back to its author ends the connection", async (t) => {
  const world = await openWorld(t);
  const { computer, ducky } = await connected(world);
  let own: Buffer | undefined;
  world.dishonest.change = ({ side, toward, data }) => {
    if (side !== "call") return [data];
    if (toward === "relay") own ??= data;
    return toward === "client" && own ? [own] : [data];
  };
  computer.stream.write("x".repeat(100));
  ducky.stream.write("y".repeat(100));
  assert.equal(await computer.ended, "lost");
  assert.equal(computer.stream.read(), null);
});

test("A relay with a certificate that this computer trusts is refused", async (t) => {
  const before = getCACertificates("default");
  const warn = process.emitWarning;
  t.after(() => {
    setDefaultCACertificates(before);
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.emitWarning = warn;
  });
  setDefaultCACertificates([...before, certificate.cert]);
  const world = await openWorld(t);
  const saved = await world.pair();
  let greeted = 0;
  world.dishonest.take = (request, accept) => {
    if (!isCall(request)) return false;
    const server = createServer(certificate, () => greeted++);
    server.on("tlsClientError", () => {});
    server.emit("connection", tunnelOf(accept()));
    return true;
  };
  const answers = (raw: Duplex) =>
    secureAsComputer(raw, identityOf("pairing", saved.id), saved.secret);
  for (const value of [undefined, "0"]) {
    // Node warns about it, and this test wants it.
    process.emitWarning = () => {};
    if (value) process.env.NODE_TLS_REJECT_UNAUTHORIZED = value;
    await assert.rejects(answers(await callWith(world, saved.door)));
  }
});

test("Two connections have nothing in common, and an old one played again reaches nobody", async (t) => {
  const world = await openWorld(t);
  const saved = await world.pair();
  const { found } = world.listen();
  const { dishonest } = world;
  const identity = identityOf("pairing", saved.id);
  const records: { mine: Buffer[]; theirs: Buffer[] }[] = [];
  for (const round of [0, 1]) {
    dishonest.seen.length = 0;
    const raw = await callWith(world, saved.door);
    const socket = await secureAsComputer(raw, identity, saved.secret);
    // Its name is that of a key that lives as long as the connection.
    const { type } = socket.getEphemeralKeyInfo() as { type?: string };
    assert.ok(type);
    await until(() => found.length > round);
    // One frame with the same text.
    socket.write(Buffer.from([0, 0, 0, 4, ...Buffer.from("same")]));
    assert.equal(String(await read(found[round].stream, 4)), "same");
    const calls = dishonest.seen.filter(({ side }) => side === "call");
    const toward = (where: string) =>
      calls.filter((p) => p.toward === where).map(({ data }) => data);
    records.push({ mine: toward("relay"), theirs: toward("client") });
    socket.destroy();
    raw.destroy();
    await found[round].ended;
  }
  // The random parts of both handshakes, and all that is encrypted.
  const pieces = ({ mine, theirs }: (typeof records)[number]) =>
    [...mine, ...theirs].map((data) => data.subarray(-32).toString("hex"));
  const first = new Set(pieces(records[0]));
  assert.ok(first.size > 3);
  assert.ok(!pieces(records[1]).some((piece) => first.has(piece)));
  // To Ducky, as the computer.
  const again = await callWith(world, saved.door);
  for (const data of records[0].mine) again.write(data);
  again.resume();
  await new Promise((resolve) => again.on("close", resolve).on("end", resolve));
  assert.equal(found.length, 2);
  // To the computer, as Ducky.
  dishonest.take = (request, accept) => {
    if (!isCall(request)) return false;
    const ws = accept();
    ws.once("message", () =>
      records[0].theirs.forEach((data) => ws.send(data, { binary: true })),
    );
    return true;
  };
  await assert.rejects(
    secureAsComputer(await callWith(world, saved.door), identity, saved.secret),
  );
});
