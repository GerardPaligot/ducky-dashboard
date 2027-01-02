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
import { leadWorld } from "../server/roadmaps.fixture.ts";
import { openPage } from "../server/page.fixture.ts";
import { fakeServices } from "../server/services.fixture.ts";
import { commandVersion, versionHeader } from "../shared/command-version.ts";
import { leadPath } from "../shared/chat.ts";
import { folder } from "../testing/folder.ts";
import { asksPage } from "./flow.fixture.ts";
import { answering, silent } from "./socket.fixture.ts";

type To = Record<string, string>;

// Without a socket, it would ask the Ducky of this computer.
async function ducky(to: To, args: string[], env = {}) {
  const command = spawn(
    process.execPath,
    ["--import", "tsx", "command/alone.fixture.ts", ...args],
    { env: { PATH: process.env.PATH, ...to, ...env } },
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
  const { local, socket } = openPage(services);
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  t.after(() => local.close());
  const { port } = local.address() as AddressInfo;
  const origin = "http://127.0.0.1:" + port;
  return { world, to: asksPage({ csrf: "", origin, socket }) };
}

const isOneSentence = ({ out, err }: { out: string; err: string }) => {
  assert.equal(out, "");
  assert.match(err, /^[^\n]+\.\n$/);
};

test("pair prints a link that pairs, and says how to keep it", async (t) => {
  const { world, to } = await start(t);
  const { code, out, err } = await ducky(to, ["pair", "run"]);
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
  const { world, to } = await start(t);
  const file = join(folder("key"), "one.header");
  writeFileSync(file, `Authorization: Bearer ${"k".repeat(43)}\n`);
  const [wrong, none, unknown, bot, noKey, noAddress] = await Promise.all([
    ducky(to, ["pair", "all"]),
    ducky(to, ["pair"]),
    ducky(to, ["join"], { HOME: folder("home") }),
    ducky(to, ["pair", "run"], { DUCKY_KEY_FILE: file }),
    ducky(to, ["pair", "run"], { DUCKY_KEY_FILE: file + "x" }),
    ducky({ ...to, DUCKY_ADDRESS: "https://ducky.example.com/x" }, [
      ...["pair", "run"],
    ]),
  ]);
  assert.deepEqual(
    [wrong, none, unknown, bot, noKey, noAddress].map(({ code }) => code),
    [2, 2, 2, 1, 1, 2],
  );
  assert.match(bot.err, /^This key can only /);
  world.ducky().use(null);
  const off = await ducky(to, ["pair", "run"]);
  assert.equal(off.code, 1);
  assert.equal(off.err, "Choose a relay in Settings first.\n");
  const stopped = await ducky(silent, ["pair", "run"]);
  assert.equal(stopped.code, 1);
  assert.match(stopped.err, /does not answer .* start it with /);
  for (const one of [wrong, none, unknown, noKey, noAddress, off, stopped])
    isOneSentence(one);
});

test("help lists every command", async () => {
  const { code, out } = await ducky({}, ["help"]);
  assert.equal(code, 0);
  assert.match(out, /ducky pair <use\|run>[\s\S]*Example: ducky pair run/);
  assert.match(out, /ducky join \[link\][\s\S]*ducky leave\n/);
});

test("A key of an agent opens only its own addresses", async (t) => {
  const { key, w } = await leadWorld(t);
  const to = asksPage(w.page());
  const file = join(folder("key"), "one.header");
  writeFileSync(file, `Authorization: Bearer ${key}\n`);
  const given = { DUCKY_KEY_FILE: file };
  const ended = file + "2";
  writeFileSync(ended, `Authorization: Bearer ${"e".repeat(43)}\n`);
  const [own, other, status, event, over, ...wrong] = await Promise.all([
    ducky(to, ["ask", leadPath], given),
    ducky(to, ["ask", "/api/check"], given),
    ducky(to, ["status", "--all"], given),
    ducky(to, ["event", "--project", "App", "ci"], given),
    ducky(to, ["ask", leadPath, "--key", ended]),
    // None of these addresses gets the key.
    ...["@example.com/", "//example.com/api/", "http://127.0.0.1:1/api/x"].map(
      (path) => ducky(to, ["ask", path], given),
    ),
    ducky(to, ["ask", "/api/../index.html"], given),
    ducky(to, ["ask", leadPath]),
  ]);
  assert.equal(own.code, 0, own.err);
  assert.ok(JSON.parse(own.out));
  for (const { code, err, out } of [other, over]) {
    assert.deepEqual([code, err], [1, ""]);
    assert.equal(typeof JSON.parse(out).error, "string");
  }
  for (const one of [status, event]) {
    assert.equal(one.code, 1);
    assert.match(one.err, /^This key can only /);
    isOneSentence(one);
  }
  for (const one of wrong) {
    assert.equal(one.code, 2, one.err);
    isOneSentence(one);
  }
});

test("The command says when it and Ducky are of different versions, or when Ducky updates", async (t) => {
  // What each Ducky answers, by the first part of the path.
  const answers: Record<string, [number, string | undefined, string]> = {
    older: [404, undefined, '{"error":"Not found."}'],
    newer: [200, String(commandVersion + 1), '{"other":1}'],
    updating: [
      409,
      String(commandVersion),
      '{"error":"Ducky is restarting for an update."}',
    ],
    broken: [502, undefined, "<html>"],
    moved: [302, undefined, ""],
  };
  const seen: string[] = [];
  const start = async (kind: string) => {
    const [status, version, body] = answers[kind];
    const to = await answering(t, (req, res) => {
      seen.push(`${kind} ${req.url} ${req.headers["x-ducky-command"]}`);
      // Nobody looks for the agent of who only reads.
      assert.equal(req.headers["x-ducky-caller"], undefined);
      if (version) res.setHeader(versionHeader, version);
      res.writeHead(status, { location: "/elsewhere" }).end(body);
    });
    return ducky(to, ["needs", "--all"]);
  };
  const all = await Promise.all(Object.keys(answers).map(start));
  for (const [i, says] of [
    /^This Ducky is older than the command\./,
    /^This command is older than Ducky\. Run npm run setup/,
    /^Ducky is restarting for an update\.$/m,
    /^Ducky does not answer at /,
    /^Ducky does not answer at /,
  ].entries()) {
    assert.equal(all[i].code, 1);
    assert.match(all[i].err, says);
    isOneSentence(all[i]);
  }
  assert.equal(seen.length, 5);
  for (const line of seen)
    assert.ok(line.endsWith(` /api/needs ${commandVersion}`), line);
});

test("An output that nobody reads to its end is no failure", async (t) => {
  const need = { title: "T".repeat(100), reason: "Read it", projects: [] };
  const answer = JSON.stringify({
    ...{ age: 0, complete: true, count: 9000, missing: [], outside: [] },
    items: Array(9000).fill(need),
  });
  const to = await answering(t, (_, res) => res.end(answer));
  const command = spawn(
    process.execPath,
    ["--import", "tsx", "command/alone.fixture.ts", "needs", "--all"],
    {
      env: {
        PATH: process.env.PATH,
        ...to,
      },
    },
  );
  let err = "";
  command.stderr.on("data", (part) => (err += part));
  command.stdout.once("data", () => command.stdout.destroy());
  const [code] = await once(command, "close");
  assert.deepEqual([code, err], [0, ""]);
});
