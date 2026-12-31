import "../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { duplexPair } from "node:stream";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { computer, until } from "../server/computers/helper.fixture.ts";
import { openJoined } from "../server/computers/joined.ts";
import { createLink } from "../server/computers/link.ts";
import { countedPython } from "../server/computers/ways.fixture.ts";
import { paths } from "../relay/wire.ts";
import { openWorld } from "../server/relay/dishonest.fixture.ts";
import { type Saved } from "../server/relay/computer.ts";
import { folder } from "../testing/folder.ts";
import { filesIn, openLog, savePairing } from "./joined-files.ts";
import { serveJoined } from "./joined-serve.ts";

// The program of the service, as its own process.

async function world(
  t: TestContext,
  change: (saved: Saved) => Saved = (s) => s,
) {
  const home = realpathSync(folder("home"));
  const files = filesIn(home);
  const relay = await openWorld(t, { times: {} });
  const saved = await relay.pair("Studio", "run");
  savePairing(files, change(saved));
  const python = countedPython();
  const service = spawn(
    process.execPath,
    ["--import", "tsx", "command/joined.ts"],
    {
      env: { PATH: python.path, HOME: home, TMPDIR: process.env.TMPDIR },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let said = "";
  service.stderr.on("data", (part) => (said += part));
  const ended = once(service, "exit") as Promise<[number]>;
  t.after(async () => {
    service.kill("SIGTERM");
    await ended;
  });
  const joined = openJoined(relay.ducky());
  t.after(joined.close);
  return {
    ...{ ended, files, home, python, relay, saved, service },
    said: () => said,
    isHere: () =>
      relay
        .ducky()
        .look()
        .pairings.some((p) => p.isHere),
    log: () => (existsSync(files.log) ? readFileSync(files.log, "utf8") : ""),
    link() {
      const events = { changed() {}, connected() {} };
      const link = createLink(computer, joined.way(saved.id), events);
      t.after(() => link.close());
      return link;
    },
  };
}

test("a Ducky with another key starts nothing", async (t) => {
  const w = await world(t, (saved) => ({ ...saved, secret: "x".repeat(43) }));
  await until(() => w.log().includes("service started"), "started");
  const { headers } = w.relay.dishonest;
  await until(
    () => headers.filter((h) => h.startsWith(paths.call)).length >= 3,
    "it called",
  );
  await wait(300);
  assert.ok(!w.log().includes("connected"));
  assert.equal(w.python.starts(), 0);
});

test("a computer that is off in Ducky is connected, and starts nothing", async (t) => {
  const w = await world(t);
  await until(() => w.log().includes("connected to "), "connected");
  await wait(500);
  assert.ok(w.isHere());
  assert.equal(w.python.starts(), 0);
});

test("the log has the names of programs, never what they get, and ends with the pairing", async (t) => {
  const w = await world(t);
  const link = w.link();
  await until(() => link.state().kind === "ready", "ready");
  const secret = "a-private-text";
  for (let i = 0; i < 3; i++)
    await link.run({ argv: ["echo", secret], stdin: secret });
  const pid = join(w.home, "pid");
  void link
    .run({
      argv: ["sh", "-c", `echo $$ > '${pid}'; exec sleep 60 # ${secret}`],
    })
    .catch(() => {});
  await until(() => existsSync(pid) && readFileSync(pid, "utf8"), "it runs");
  // As `ducky leave` does first.
  rmSync(w.files.pairing);
  assert.deepEqual((await w.ended)[0], 0);
  assert.throws(() => process.kill(Number(readFileSync(pid, "utf8")), 0));
  const lines = w
    .log()
    .trim()
    .split("\n")
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ""));
  assert.equal(lines.filter((l) => l === "started echo").length, 1);
  assert.ok(lines.includes("started echo 2 times more"));
  assert.ok(lines.includes("started sh"));
  assert.equal(lines.at(-1), "service stopped");
  assert.ok(!w.log().includes(secret));
  assert.equal(statSync(w.files.log).mode & 0o777, 0o600);
  assert.equal(w.said(), "");
});

test("a pairing for a computer that uses Ducky serves nobody", async (t) => {
  const w = await world(t, (saved) => ({ ...saved, kind: "use" }));
  assert.equal((await w.ended)[0], 1);
  assert.match(w.said(), /not for a computer that runs agents/);
  assert.equal(w.log(), "");
});

test("a computer without Python says 127", async (t) => {
  const [stream, ducky] = duplexPair();
  const home = realpathSync(folder("home"));
  const log = { started() {} };
  const env = { HOME: home, PATH: home };
  const one = serveJoined({ stream }, { log, env });
  t.after(() => one.stop());
  let got = "";
  ducky.on("data", (part) => (got += part));
  await until(() => got.includes("\n"), "its first line");
  assert.equal(got, '{"joined":1}\n');
  ducky.write("anything\n");
  await one.ended;
  await until(() => got.includes("exit"), "its last line");
  assert.equal(got, '{"joined":1}\n\n{"exit":127}\n');
});

test("a connection that ends lets the helper finish, and a stop does not wait for it", async () => {
  const home = realpathSync(folder("home"));
  const log = { started() {} };
  // It does not end by itself.
  writeFileSync(
    join(home, "python3"),
    "#!/bin/sh\ntrap '' TERM\nwhile :; do sleep 0.1; done\n",
    { mode: 0o700 },
  );
  const [near, far] = duplexPair();
  const one = serveJoined(
    { stream: near },
    { log, env: { HOME: home, PATH: `${home}:/usr/bin:/bin` }, patience: 400 },
  );
  far.write("x");
  await wait(200);
  const start = Date.now();
  await one.stop();
  assert.ok(Date.now() - start >= 390);
});

test("the log counts each program once in an hour, and moves when it is long", () => {
  const files = filesIn(folder("home"));
  let now = Date.UTC(2026, 0, 1, 10);
  const log = openLog(files, () => now);
  const lines = () =>
    readFileSync(files.log, "utf8")
      .trim()
      .split("\n")
      .map((l) => l.slice(11, 16) + l.slice(24));
  for (const name of ["git fetch", "git fetch", "gh"]) log.started(name);
  assert.deepEqual(lines(), ["10:00 started git fetch", "10:00 started gh"]);
  now += 3_600_000;
  log.look();
  log.started("gh");
  assert.deepEqual(lines().slice(2), [
    "11:00 started git fetch 1 time more",
    "11:00 started gh",
  ]);
  log.note("x".repeat(1_000_001));
  assert.equal(existsSync(files.oldLog), false);
  log.note("last");
  assert.deepEqual(lines(), ["11:00 last"]);
  assert.ok(statSync(files.oldLog).size > 1_000_000);
});
