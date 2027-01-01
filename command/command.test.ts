import "../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openWorld } from "../server/relay/dishonest.fixture.ts";
import { join as joinDucky } from "../server/relay/computer.ts";
import { createDucky } from "../server/server.ts";
import { fakeServices } from "../server/services.fixture.ts";
import { folder } from "../testing/folder.ts";

// Without DUCKY_ADDRESS, it would ask the Ducky of this computer.
async function ducky(address: string, args: string[], env = {}) {
  const command = spawn(
    process.execPath,
    ["--import", "tsx", "command/index.ts", ...args],
    { env: { PATH: process.env.PATH, DUCKY_ADDRESS: address, ...env } },
  );
  let [out, err] = ["", ""];
  command.stdout.on("data", (part) => (out += part));
  command.stderr.on("data", (part) => (err += part));
  const [code] = await once(command, "close");
  return { code, out, err };
}

async function start(t: TestContext) {
  const world = await openWorld(t);
  const services = { ...fakeServices, relay: world.ducky() };
  const { local } = createDucky(services);
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  t.after(() => local.close());
  const { port } = local.address() as AddressInfo;
  return { world, address: "http://127.0.0.1:" + port };
}

const isOneSentence = ({ out, err }: { out: string; err: string }) => {
  assert.equal(out, "");
  assert.match(err, /^[^\n]+\.\n$/);
};

test("pair prints a link that pairs, and says how to keep it", async (t) => {
  const { world, address } = await start(t);
  const { code, out, err } = await ducky(address, ["pair", "run"]);
  assert.equal(code, 0, err);
  const [link, empty, about] = out.split("\n");
  assert.equal(empty, "");
  assert.match(about, /^It works once, until \d\d:\d\d\. Who has it can pair/);
  const saved = await joinDucky(link, {
    ...{ name: "Studio", agree: () => true, save: () => {} },
  });
  assert.equal(saved.kind, "run");
  assert.equal(world.ducky().look().pairings.length, 1);
});

test("Each failure has its exit code and one sentence", async (t) => {
  const { world, address } = await start(t);
  const file = join(folder("key"), "one.header");
  writeFileSync(file, `Authorization: Bearer ${"k".repeat(43)}\n`);
  const [wrong, none, unknown, bot, noKey, noAddress] = await Promise.all([
    ducky(address, ["pair", "all"]),
    ducky(address, ["pair"]),
    ducky(address, ["join"], { HOME: folder("home") }),
    ducky(address, ["pair", "run"], { DUCKY_KEY_FILE: file }),
    ducky(address, ["pair", "run"], { DUCKY_KEY_FILE: file + "x" }),
    ducky("https://ducky.example.com/x", ["pair", "run"]),
  ]);
  assert.deepEqual(
    [wrong, none, unknown, bot, noKey, noAddress].map(({ code }) => code),
    [2, 2, 2, 1, 1, 2],
  );
  assert.match(bot.err, /^This key can only /);
  world.ducky().use(null);
  const off = await ducky(address, ["pair", "run"]);
  assert.equal(off.code, 1);
  assert.equal(off.err, "Choose a relay in Settings first.\n");
  // Nobody listens on this port.
  const stopped = await ducky("http://127.0.0.1:1", ["pair", "run"]);
  assert.equal(stopped.code, 1);
  assert.match(stopped.err, /does not answer .* start it with /);
  for (const one of [wrong, none, unknown, noKey, noAddress, off, stopped])
    isOneSentence(one);
});

test("help lists every command", async () => {
  const { code, out } = await ducky("http://127.0.0.1:1", ["help"]);
  assert.equal(code, 0);
  assert.match(out, /ducky pair <use\|run>[\s\S]*Example: ducky pair run/);
  assert.match(out, /ducky join \[link\][\s\S]*ducky leave\n/);
});
