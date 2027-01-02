import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { leadPath } from "../shared/chat.ts";
import { commandVersion } from "../shared/command-version.ts";
import { answering } from "../command/socket.fixture.ts";
import { folder } from "../testing/folder.ts";
import { openCommand } from "./command.ts";
import { ComputerAway } from "./computers/away.ts";
import { diskHere } from "./computers/disk.ts";
import { until } from "./computers/helper.fixture.ts";
import { type Link } from "./computers/link.ts";
import { computersWith, pretend } from "./computers/pretend.fixture.ts";
import { type Command, runHere } from "./computers/run.ts";
import { NotStarted } from "./refusal.ts";
import { leadWorld } from "./roadmaps.fixture.ts";

const address = "http://127.0.0.1:4000";

function world(t: TestContext) {
  const there = pretend();
  const computers = computersWith(there);
  t.after(() => computers.close());
  const agents = dirname(there.there.keys);
  const launcher = agents + "/ducky";
  there.programs.node = () => ["/usr/bin/node", "22.1.0"];
  there.programs[launcher] = () => "1";
  const notes: string[] = [];
  const dbPath = join(folder("command"), "ducky.sqlite");
  const open = (at = address, now?: () => number) =>
    openCommand({
      ...{ address: at, computers, dbPath, home: folder("home") },
      socket: "/door/command.sock",
      note: (text) => notes.push(text),
      now,
    });
  const writes = () =>
    there.state.asked.filter((asked) => asked === "write").length;
  return { agents, computers, dbPath, launcher, notes, open, there, writes };
}

// Runs a launcher as the shell of an agent does.
const use = (launcher: string, args: string[], input = "", env = {}) =>
  new Promise<{ code: unknown; out: string; err: string }>((resolve) => {
    const child = execFile(
      launcher,
      args,
      { encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...env } },
      (error, out, err) => resolve({ code: error?.code ?? 0, out, err }),
    );
    child.stdin!.on("error", () => {});
    child.stdin!.end(input);
  });

test("Another computer gets the command once, and again when it changes", async (t) => {
  const w = world(t);
  const ducky = w.open();
  // Two starts at the same time share one try.
  const paths = await Promise.all([
    ducky.at(w.there.computer),
    ducky.at(w.there.computer),
  ]);
  assert.deepEqual(paths, [w.launcher, w.launcher]);
  assert.equal(w.writes(), 3);
  const files = readdirSync(w.there.path(w.agents)).sort();
  assert.deepEqual(files, ["ducky", "ducky.mjs", "keys", "no-key.header"]);
  const mode = (name: string) =>
    statSync(w.there.path(join(w.agents, name))).mode & 0o777;
  assert.deepEqual([mode("ducky"), mode("ducky.mjs")], [0o700, 0o600]);
  const text = () => readFileSync(w.there.path(w.launcher), "utf8");
  assert.ok(text().includes(`DUCKY_SOCKET='${w.there.there.socket}'`));
  const first = text();

  // Another connection looks, and writes nothing that is the same.
  w.there.become("ready");
  assert.equal(await ducky.at(w.there.computer), w.launcher);
  assert.equal(await w.open().at(w.there.computer), w.launcher);
  assert.equal(w.writes(), 3);
  // Another address of Ducky changes the launcher.
  await w.open("http://127.0.0.1:4001").at(w.there.computer);
  assert.equal(w.writes(), 6);
  assert.notEqual(text(), first);
  rmSync(w.there.path(join(w.agents, "ducky.mjs")));
  await w.open("http://127.0.0.1:4001").at(w.there.computer);
  assert.equal(w.writes(), 9);
  assert.deepEqual(w.notes, []);
});

const fails =
  (error = {}) =>
  () => {
    throw Object.assign(Error("private"), error);
  };

test("A computer that cannot run the command says why, and is asked again after a minute", async (t) => {
  const w = world(t);
  const { [w.launcher]: runs, node } = w.there.programs;
  const nodeThere =
    "The command of Ducky cannot run on The Linux computer, and an agent needs it to answer. Nothing was started or sent. Install Node.js 22 or later there, then try again in one minute.";
  for (const [name, program, message] of [
    ["node", fails(), nodeThere],
    ["node", () => ["/usr/bin/node", "20.19.0"], nodeThere],
    ["node", () => ["node", "22.0.0"], nodeThere],
    [w.launcher, fails(), nodeThere],
    [
      w.launcher,
      ({ argv }: Command) => (argv[1] === "ask" ? fails()() : "1"),
      "The command of Ducky cannot reach Ducky on The Linux computer, and an agent needs it to answer. Nothing was started or sent. Turn The Linux computer off and on again in the settings of Ducky, then try again in one minute.",
    ],
  ] as const) {
    Object.assign(w.there.programs, { node, [w.launcher]: runs });
    w.there.programs[name] = program;
    let now = 0;
    const ducky = w.open(address, () => now);
    const at = () => ducky.at(w.there.computer, "/keys/one.header");
    await assert.rejects(at, { message, temporary: true });
    Object.assign(w.there.programs, { node, [w.launcher]: runs });
    now = 59_999;
    await assert.rejects(at, { message });
    now = 60_000;
    assert.equal(await at(), w.launcher);
  }
  assert.equal(w.notes.length, 5);
  for (const note of w.notes)
    assert.match(note, /on computer 1, so no agent starts there\.$/);
});

test("The command runs once a minute for the starts, and a refusal says that it reached Ducky", async (t) => {
  const w = world(t);
  let now = 0;
  const ducky = w.open(address, () => now);
  const ran = () =>
    w.there.state.asked.filter((asked) => asked.startsWith(w.launcher));
  w.there.programs[w.launcher] = ({ argv }) =>
    argv[1] === "ask" ? fails({ code: 1, stdout: "{}" })() : "1";
  const at = () => ducky.at(w.there.computer, "/keys/one.header");
  for (const [time, count] of [
    [0, 1],
    [59_999, 1],
    [60_000, 2],
  ]) {
    now = time;
    await at();
    assert.equal(ran().length, count);
  }
  w.there.programs[w.launcher] = fails();
  now = 120_000;
  await assert.rejects(at, NotStarted);
});

test("An open page keeps the command ready, and a start still says why it cannot run", async (t) => {
  const w = world(t);
  let now = 0;
  const ducky = w.open(address, () => now);
  const ran = () =>
    w.there.state.asked.filter((asked) => asked.startsWith(w.launcher)).length;
  const runs = w.there.programs[w.launcher];
  const at = () => ducky.at(w.there.computer, "/keys/one.header");
  // The start shares the check that runs.
  ducky.keepReady();
  await at();
  assert.equal(ran(), 1);
  // A page asks every 15 seconds.
  for (const [time, count] of [
    [15_000, 1],
    [30_000, 2],
    [45_000, 2],
    [60_000, 3],
  ]) {
    now = time;
    ducky.keepReady();
    await at();
    assert.equal(ran(), count, String(time));
  }

  // A check that fails takes back the success of before, and the start says why.
  w.there.programs[w.launcher] = fails();
  now = 90_000;
  ducky.keepReady();
  await until(() => ran() === 4, "the check");
  assert.deepEqual(w.notes, []);
  await assert.rejects(at, NotStarted);
  assert.equal(w.notes.length, 1);
  // Its refusal stays for a minute, and then the page makes the command ready again.
  w.there.programs[w.launcher] = runs;
  now = 149_999;
  ducky.keepReady();
  await setImmediate();
  await assert.rejects(at, NotStarted);
  now = 180_000;
  ducky.keepReady();
  await at();

  // Nothing runs on one that is away.
  const before = w.there.state.asked.length;
  w.there.become("away");
  now = 240_000;
  ducky.keepReady();
  await setImmediate();
  assert.equal(w.there.state.asked.length, before);
});

test("A computer where the files cannot be written is tried again at the start", async (t) => {
  const w = world(t);
  const ducky = w.open();
  const { node } = w.there.programs;
  let asked = 0;
  w.there.programs.node = () => (asked++, fails()());
  ducky.keepReady();
  await until(() => asked === 1, "the files");
  await setImmediate();
  w.there.programs.node = node;
  assert.equal(
    await ducky.at(w.there.computer, "/keys/one.header"),
    w.launcher,
  );
  assert.deepEqual(w.notes, []);
});

test("A computer that is away is tried again, and nothing is said about it", async (t) => {
  const w = world(t);
  const ducky = w.open();
  w.there.state.lost = "after";
  await assert.rejects(ducky.at(w.there.computer), ComputerAway);
  assert.equal(await ducky.at(w.there.computer), w.launcher);
  assert.deepEqual(w.notes, []);
});

test("The launcher runs the whole command here, and says when Node.js is gone", async (t) => {
  const l = await leadWorld(t);
  l.w.services.shared = true;
  await l.w.restart();
  const { origin, socket } = l.w.page();
  const home = folder("home");
  // Neither a space nor a quote in a path can end a word of the shell.
  const dbPath = join(folder("command"), "a 'b", "ducky.sqlite");
  mkdirSync(dirname(dbPath));
  const command = openCommand({
    ...{ address: origin, dbPath, home, note: assert.fail, socket },
  });
  const launcher = await command.at();
  assert.equal(launcher, join(dirname(dbPath), "ducky-command", "ducky"));
  assert.equal(statSync(dirname(launcher)).mode & 0o777, 0o700);
  assert.deepEqual(await use(launcher, ["version"]), {
    ...{ code: 0, out: `${commandVersion}\n`, err: "" },
  });
  const key = join(folder("key"), "one.header");
  writeFileSync(key, `Authorization: Bearer ${l.key}\n`);
  assert.equal(await command.at(undefined, key), launcher);
  const none = join(dirname(launcher), "no-key.header");
  assert.match(
    (await use(launcher, ["ask", "/api/none", "--key", none])).out,
    /error/,
  );
  const read = await use(launcher, ["ask", leadPath, "--key", key]);
  assert.equal(read.code, 0, read.err);
  assert.deepEqual(JSON.parse(read.out), (await l.ask("GET")).body);
  let asked = 0;
  l.w.services.command = { ...command, keepReady: () => void asked++ };
  await l.w.get("snapshot");
  assert.equal(asked, 1);
  const status = await use(launcher, ["status", "--all"]);
  assert.match(status.out, /Nothing needs you|Needs you/, status.err);

  // These use the folder of Ducky, which this one file is not in.
  for (const name of ["join", "leave", "dashboard"]) {
    const { code, err } = await use(launcher, [name]);
    const how = `in the folder of Ducky, after npm ci: npm run --silent ducky -- ${name}\n`;
    assert.deepEqual([code, err], [1, "Run this " + how]);
  }

  await command.install();
  const link = join(home, ".local/bin/ducky");
  assert.equal(readlinkSync(link), launcher);
  assert.equal(command.installed()!.path, "~/.local/bin/ducky");
  assert.equal((await use(link, ["version"])).out, `${commandVersion}\n`);

  const text = readFileSync(launcher, "utf8");
  writeFileSync(launcher, text.replaceAll(process.execPath, "/gone/node"));
  assert.deepEqual(await use(launcher, ["version"]), {
    ...{ code: 1, out: "" },
    err: "The command of Ducky cannot run, because Node.js is not where it was. Restart Ducky.\n",
  });
});

test("Two copies never reach each other, also when the shell names another one", async (t) => {
  const copy = async (name: string) => {
    const env = await answering(t, (_, res) => res.end(JSON.stringify(name)));
    const command = openCommand({
      ...{ address, home: folder("home"), note: assert.fail },
      ...{ dbPath: join(folder(name), "a.sqlite"), socket: env.DUCKY_SOCKET },
    });
    return await command.at();
  };
  const one = await copy("one");
  const two = await copy("two");
  const key = join(folder("key"), "one.header");
  writeFileSync(key, `Authorization: Bearer ${"k".repeat(43)}\n`);
  const env = { DUCKY_DB: dirname(two), DUCKY_PORT: "1" };
  const ask = async (launcher: string) =>
    (await use(launcher, ["ask", leadPath, "--key", key], "", env)).out;
  assert.deepEqual(await Promise.all([ask(one), ask(two)]), ['"one"', '"two"']);
});

test("On another computer, the command goes through the private socket", async (t) => {
  const l = await leadWorld(t);
  const { origin } = l.w.page();
  const top = folder("sock");
  const [keys, socket] = [join(top, "keys"), join(top, "s")];
  mkdirSync(keys, { mode: 0o700 });
  let used = 0;
  const tunnel = createServer((near) => {
    used++;
    const far = connect(Number(new URL(origin).port), "127.0.0.1");
    near.pipe(far).pipe(near);
    for (const end of [near, far]) end.on("error", () => near.destroy());
  }).listen(socket);
  await once(tunnel, "listening");
  t.after(() => tunnel.close());
  const link = {
    ...{ disk: diskHere, run: runHere },
    there: () => ({ keys, socket }),
    state: () => ({ since: "" }),
  } as unknown as Link;
  const launcher = (await openCommand({
    ...{ address: origin, dbPath: join(top, "x.sqlite"), home: top, socket },
    computers: { link: () => link, saved: () => [] },
    note: assert.fail,
  }).at("computer-1a2b3c4d"))!;
  assert.equal(launcher, join(top, "ducky"));
  const key = join(keys, "one.header");
  writeFileSync(key, `Authorization: Bearer ${l.key}\n`);
  const { code, err, out } = await use(launcher, [
    ...["ask", leadPath, "--key", key],
  ]);
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out), (await l.ask("GET")).body);
  assert.equal(used, 1);
  assert.ok(!existsSync(join(top, "x-command")));
});
