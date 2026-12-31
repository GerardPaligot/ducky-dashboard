import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join as joinPath, relative } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { join, type Saved } from "./computer.ts";
import {
  openWorld,
  shortTimes,
  until,
  type World,
} from "./dishonest.fixture.ts";
import { linkOf, partsOf } from "./link.ts";

const use = (link: string, changed: Partial<Parameters<typeof join>[1]> = {}) =>
  join(link, {
    ...{ name: "Studio", times: shortTimes },
    ...{ agree: () => true, save: () => {} },
    ...changed,
  });
const names = (world: World) =>
  world
    .ducky()
    .look()
    .pairings.map((p) => p.name);
const refused = { reason: "refused" };

test("A link pairs one computer, which then stays", async (t) => {
  const world = await openWorld(t);
  const link = world.link("run");
  const order: string[] = [];
  const saved = await use(link, {
    agree({ ducky, kind }) {
      assert.ok(ducky && !ducky.endsWith(".local"));
      assert.equal(kind, "run");
      order.push("agree");
      return true;
    },
    async save(given) {
      await wait(20);
      assert.deepEqual(names(world), []);
      order.push("save " + given.id);
    },
  });
  assert.deepEqual(order, ["agree", "save " + saved.id]);
  assert.deepEqual(names(world), ["Studio"]);
  assert.notEqual(saved.secret, partsOf(link).secret);
  await assert.rejects(use(link), refused);
  await world.stay(saved).next();
  // The door of the link is gone from the relay too.
  await until(() => world.ducky().look().pairings[0].isHere);
  await assert.rejects(use(link), refused);
  assert.deepEqual(names(world), ["Studio"]);
});

test("A link ends after its time, after a new one and after a restart", async (t) => {
  const world = await openWorld(t, { times: { ...shortTimes, link: 150 } });
  const old = world.link();
  await wait(200);
  await assert.rejects(use(old), refused);
  const first = world.link();
  const second = world.link();
  await assert.rejects(use(first), refused);
  await use(second);
  const third = world.link();
  world.restartDucky();
  await world.ready();
  await assert.rejects(use(third), refused);
  // One that is used when its time ends.
  const late = use(world.link(), {
    agree: () => wait(300).then(() => true),
  });
  await assert.rejects(late, refused);
  assert.deepEqual(names(world), ["Studio"]);
});

test("A link lasts ten minutes, which Ducky checks itself", async (t) => {
  const world = await openWorld(t);
  const { link, expiresAt } = world.ducky().offer("use");
  const left = Date.parse(expiresAt) - Date.now();
  assert.ok(left > 595_000 && left <= 600_000);
  // The clock moves, and no timer of Ducky does.
  const clock = Date.now;
  t.after(() => (Date.now = clock));
  const late = use(link, {
    agree() {
      Date.now = () => clock() + 600_000;
      return true;
    },
  });
  await assert.rejects(late);
  Date.now = clock;
  assert.deepEqual(names(world), []);
});

test("Of two computers with the same link, one is paired", async (t) => {
  const world = await openWorld(t);
  const link = world.link();
  let here = 0;
  const both = async () => {
    here++;
    await until(() => here === 2);
    return true;
  };
  const results = await Promise.allSettled([
    use(link, { name: "One", agree: both }),
    use(link, { name: "Two", agree: both }),
  ]);
  const paired = results.filter((r) => r.status === "fulfilled");
  assert.equal(paired.length, 1);
  assert.equal(names(world).length, 1);
});

test("A no changes nothing, and the link still works", async (t) => {
  const world = await openWorld(t);
  const link = world.link();
  let isSaved = false;
  await assert.rejects(
    use(link, { agree: () => false, save: () => void (isSaved = true) }),
    { reason: "declined" },
  );
  assert.equal(isSaved, false);
  // Neither does a file that could not be written.
  await assert.rejects(
    use(link, { save: () => Promise.reject(Error("No space")) }),
    /No space/,
  );
  assert.deepEqual(names(world), []);
  await use(link);
  assert.deepEqual(names(world), ["Studio"]);
});

test("A lost last answer is not known, and staying tells", async (t) => {
  const world = await openWorld(t);
  let saved: Saved | undefined;
  let asked = 0;
  const lost = use(world.link(), {
    save(given) {
      saved = given;
      world.dishonest.change = ({ side, toward, data }) => {
        if (side === "answer" && toward === "relay" && names(world).length) {
          asked++;
          return [];
        }
        return [data];
      };
    },
  });
  await assert.rejects(lost, { reason: "unknown" });
  assert.ok(asked > 0);
  world.dishonest.change = undefined;
  assert.deepEqual(names(world), ["Studio"]);
  const { pairing } = await world.stay(saved!).next();
  assert.equal(pairing.id, saved!.id);
});

test("Ducky refuses a name or a field that is wrong", async (t) => {
  const world = await openWorld(t);
  const link = world.link();
  for (const name of ["", "x".repeat(41), "a\nb", "x".repeat(5_000)])
    await assert.rejects(use(link, { name }));
  assert.deepEqual(names(world), []);
  await use(link);
});

test("At most 32 computers are paired", async (t) => {
  const world = await openWorld(t);
  for (let i = 0; i < 32; i++) await world.pair("Computer " + i);
  assert.throws(() => world.ducky().offer("use"), {
    status: 409,
    message: /Remove one/,
  });
});

test("Only a whole link is read", () => {
  const parts = {
    url: "https://relay.example.com:8443",
    ...{ address: "a".repeat(43), door: "d".repeat(22) },
    ...{ id: "i".repeat(22), secret: "s".repeat(43) },
  };
  const link = linkOf(parts);
  assert.match(link, /^ducky:\/\/relay\.example\.com:8443\/a{43}#d/);
  assert.deepEqual(partsOf(` ${link}\n`), parts);
  const local = { ...parts, url: "http://127.0.0.1:8080" };
  assert.deepEqual(partsOf(linkOf(local)), local);
  for (const wrong of [
    "",
    link.replace("ducky:", "https:"),
    link.slice(0, -1),
    link + "s",
    link.replace("#", "/x#"),
    link.replace("#d", "#"),
    link.replace("relay.", "me@relay."),
    link.replace("relay.example.com:8443", "127.0.0.1.example.com:x"),
  ])
    assert.throws(() => partsOf(wrong), /not a whole link/, wrong);
});

test("The side of the other computer needs nothing else of the server", () => {
  const found = new Set<string>();
  const follow = (file: string) => {
    if (found.has(file)) return;
    found.add(file);
    const code = readFileSync(file, "utf8");
    // A type is gone when it runs.
    for (const [, what, from] of code.matchAll(
      /^import ([^;]*?) from "(\.[^"]+)"/gm,
    ))
      if (!/^\{\s*(type [^,}]+,?\s*)+\}$/.test(what))
        follow(joinPath(dirname(file), from));
  };
  follow("server/relay/computer.ts");
  assert.ok(existsSync("server/relay") && readdirSync("server/relay").length);
  const outside = [...found].filter(
    (file) =>
      file.startsWith("server/") &&
      relative("server/relay", file).startsWith(".."),
  );
  assert.deepEqual(outside, []);
  assert.ok(found.has("relay/wire.ts") || found.has("server/relay/frames.ts"));
});
