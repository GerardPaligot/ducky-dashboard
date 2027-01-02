import assert from "node:assert/strict";
import fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";

// Before it loads anything of Ducky.
if (process.env.RUNNER_ENVIRONMENT !== "github-hosted")
  throw Error("This runs only on a machine of GitHub.");

// Ducky with the real systemd, on an account that `linux-real.sh` made. The restart of the
// computer is between the two phases, so the first one leaves its service.
const { acrossVersions } = await import("./across.fixture.ts");
const { ownRepository } = await import("../services/github/main.ts");
const { readProgress } = await import("../server/storage/release.ts");
const { startJob } = await import("../server/updates.ts");
const { linux, placeOf } = await import("./linux.fixture.ts");
const { until } = await import("./release.fixture.ts");
const { manager } = await import("./service.mjs");
const { inTerminal } = await import("../command/terminal.fixture.ts");
const { createRelay } = await import("../relay/relay.ts");
const { readSettings } = await import("../relay/settings.ts");
const { openRelay } = await import("../server/relay/index.ts");
const { freePort, newcomer, pretend } = await import("./setup.fixture.ts");

const home = homedir();
const label = "local.ducky.server";
const page = "local.ducky.dashboard";
const kept = join(home, "kept.json");
const db = join(home, ".ducky/projects.sqlite");
const units = join(home, ".config/systemd/user");

// Only gh, npm and the agent tools are false here.
const world = (t: Parameters<typeof newcomer>[0]) =>
  newcomer(t, async (t) => {
    const f = await pretend(
      t,
      {
        ...linux,
        text: undefined,
        check: undefined,
        tools(add) {
          linux.tools(add);
          for (const name of ["systemctl", "loginctl"]) {
            fs.rmSync(join(add.bin, name), { force: true });
            fs.symlinkSync(placeOf(name), join(add.bin, name));
          }
        },
        env: () => ({ XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR }),
      },
      home,
    );
    // The layer runs in this process too, and `testing/setup.ts` refuses its commands.
    process.env.PATH = f.env.PATH;
    return f;
  });

const pidNow = async () => (await manager!.state(label))?.pid;
const runs = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const modeOf = (path: string) => fs.statSync(path).mode & 0o777;

// Waits for a version, because the service needs ten seconds to come back.
async function shows(f: Awaited<ReturnType<typeof world>>, version: string) {
  const { DUCKY_PORT } = f.service().env;
  let shown = "";
  for (const end = Date.now() + 60_000; Date.now() < end;) {
    shown = await f.page(DUCKY_PORT).catch(() => "");
    if (shown === version) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  assert.equal(shown, version);
}

// Without the commands that `testing/setup.ts` refuses.
const path = process.env
  .PATH!.split(":")
  .filter((folder) => !/\/no-[^/]+$/.test(folder))
  .join(":");
const joinedLabel = "local.ducky.computer";
const joinedPort = join(home, "relay-port.json");

// An invented Ducky and its relay, on a port that the next phase uses again.
async function openDucky(t: TestContext, port: number) {
  const folder = join(home, "invented");
  fs.mkdirSync(folder, { recursive: true });
  const ducky = openRelay({
    ...{ dbPath: join(folder, "projects.sqlite"), note() {} },
  });
  ducky.use("http://127.0.0.1:" + port);
  const [, address] = ducky.look().allow.split("=");
  const relay = createRelay(readSettings({ RELAY_ALLOW: address }), () => {});
  relay.server.listen(port, "127.0.0.1");
  t.after(async () => {
    ducky.close();
    await relay.close();
  });
  return {
    ducky,
    async sees(isHere: boolean) {
      const now = () => ducky.look().pairings.some((p) => p.isHere);
      for (const end = Date.now() + 60_000; Date.now() < end;) {
        if (now() === isHere) return;
        await new Promise((done) => setTimeout(done, 200));
      }
      const log = join(home, ".ducky-computer/log.txt");
      assert.equal(now(), isHere, fs.readFileSync(log, "utf8"));
    },
  };
}

const terminalEnv = () => {
  // `ducky join` only asks Git for its version, and this file cannot start the real one.
  const bin = join(home, "terminal");
  fs.mkdirSync(bin, { recursive: true });
  const git = "#!/bin/sh\necho git version 2.50.0\n";
  fs.writeFileSync(join(bin, "git"), git, { mode: 0o755 });
  const PATH = bin + ":" + path;
  process.env.PATH = PATH;
  const { HOME, XDG_RUNTIME_DIR } = process.env;
  return { HOME, XDG_RUNTIME_DIR, PATH, SHELL: "/bin/bash" };
};

if (process.env.DUCKY_PHASE === "install")
  test("A computer joins a Ducky in a terminal", async (t) => {
    const env = terminalEnv();
    const port = await freePort();
    fs.writeFileSync(joinedPort, JSON.stringify(port));
    const { ducky, sees } = await openDucky(t, port);
    for (const end = Date.now() + 30_000; ducky.look().state !== "ready";) {
      assert.ok(Date.now() < end, "The relay did not answer.");
      await new Promise((done) => setTimeout(done, 100));
    }
    const { code, said } = await inTerminal(
      ["join", ducky.offer("run").link],
      env,
    );
    assert.equal(code, 0, said);
    await sees(true);
    assert.equal(modeOf(manager!.fileOf(joinedLabel)), 0o600);
  });
else
  test("A computer that joined comes back after a restart, and leaves", async (t) => {
    const env = terminalEnv();
    const port = JSON.parse(fs.readFileSync(joinedPort, "utf8"));
    const { sees } = await openDucky(t, port);
    // Nobody signed in, and nobody started it.
    await sees(true);
    const { code, said } = await inTerminal(["leave"], env);
    assert.equal(code, 0, said);
    await sees(false);
    assert.equal(await manager!.state(joinedLabel), undefined);
    const left = fs
      .readdirSync(units, { recursive: true })
      .filter((name) => String(name).includes(joinedLabel));
    assert.deepEqual(left, []);
  });

// What an agent is for the server: a program that must outlive it. The block keeps its names
// apart from those of the pretend Ducky.
const startsChild = `
{
  const { spawn } = await import("node:child_process");
  const { existsSync, writeFileSync } = await import("node:fs");
  if (!existsSync(env.HOME + "/child")) {
    const child = spawn("sleep", ["3000"], { detached: true, stdio: "ignore" });
    child.unref();
    writeFileSync(env.HOME + "/child", String(child.pid));
  }
}`;

if (process.env.DUCKY_PHASE === "install")
  test("Ducky is installed, comes back, updates and returns", async (t) => {
    const f = await world(t);
    f.publish("one", { broken: startsChild });
    const done = await f.setup();
    assert.ok(done.ok, done.text);
    // The account has bash, and nothing gives SHELL to this setup.
    assert.match(done.text, /\nAdd this line to ~\/\.bashrc, then /);
    await shows(f, "one");
    assert.equal(f.terminal(), "one");
    assert.ok((await manager!.state(page))?.pid);
    const child = Number(fs.readFileSync(join(home, "child"), "utf8"));
    assert.ok(runs(child));
    for (const path of [
      ...[f.plist("server"), join(f.live, "server.log")],
      join(f.live, "services"),
    ])
      assert.equal(modeOf(path), 0o600, path);
    const open = new DatabaseSync(db);
    open.exec("INSERT INTO note VALUES ('kept')");
    open.close();

    const first = (await pidNow())!;
    process.kill(first, "SIGKILL");
    await until(() => f.starts().length === 2);
    await shows(f, "one");
    assert.notEqual(await pidNow(), first);
    assert.ok(runs(child));

    // As the page starts it.
    const two = f.publish("two");
    const script = join(f.ducky, "deploy/release.mjs");
    const date = "2026-01-03T10:00:00Z";
    await startJob(f.live, [script, "update", two, date, ownRepository]);
    await until(() => {
      const now = readProgress(f.live);
      return now?.commit === two && ["done", "failed"].includes(now.step);
    });
    const output = join(f.live, "update-output.log");
    assert.equal(
      readProgress(f.live)?.step,
      "done",
      fs.readFileSync(output, "utf8"),
    );
    await shows(f, "two");
    assert.equal(f.current(), two);
    assert.equal(modeOf(output), 0o600);
    const job = manager!.fileOf("local.ducky.update");
    await until(() => !fs.existsSync(job));
    assert.ok(runs(child));

    f.publish("three", { broken: 'throw Error("broken");' });
    const failed = await f.start(script, ["latest"]).done;
    assert.equal(failed.ok, false);
    assert.match(failed.text, /is live again/);
    await shows(f, "two");

    const back = await f.start(script, ["rollback"]).done;
    assert.ok(back.ok, back.text);
    await shows(f, "one");
    assert.ok(runs(child));
    const { length } = f.starts();
    fs.writeFileSync(kept, JSON.stringify({ starts: length }));
  });
else
  test("Ducky starts with the computer, and a removal leaves only the data", async (t) => {
    const f = await world(t);
    const { starts } = JSON.parse(fs.readFileSync(kept, "utf8"));
    // Nobody signed in, and nobody started it.
    await shows(f, "one");
    assert.equal(f.starts().length, starts + 1);

    const removed = await f.setup(["remove"]);
    assert.ok(removed.ok, removed.text);
    for (const one of [label, page])
      assert.equal(await manager!.state(one), undefined);
    assert.equal(f.terminal(), undefined);
    const left = fs
      .readdirSync(units, { recursive: true })
      .filter((path) => String(path).includes("local.ducky."));
    assert.deepEqual(left, []);
    const open = new DatabaseSync(db);
    const notes = open.prepare("SELECT value FROM note").all();
    open.close();
    assert.deepEqual(
      notes.map(({ value }) => value),
      ["kept"],
    );
    const again = await f.setup(["remove"]);
    assert.match(again.text, /^Nothing is installed\./);
  });

// The last phase, because it needs an account without Ducky.
if (process.env.DUCKY_PHASE === "after")
  test("The last version with one service updates to this one, and comes back", async (t) => {
    const f = await world(t);
    fs.rmSync(f.live, { recursive: true });
    fs.mkdirSync(f.live, { mode: 0o700 });
    // `ducky` of a version looks at the folder of this test.
    const root = join(import.meta.dirname, "..");
    await acrossVersions(
      f,
      {
        ...{ old: join(home, "before"), now: root },
        packages: join(root, "node_modules"),
      },
      async () => {
        const states = [label, page].map(async (one) =>
          (await manager!.state(one)) ? [one] : [],
        );
        return (await Promise.all(states)).flat();
      },
    );
    const removed = await f.setup(["remove"]);
    assert.ok(removed.ok, removed.text);
  });
