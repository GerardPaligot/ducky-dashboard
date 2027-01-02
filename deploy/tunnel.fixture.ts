// The tunnel of the paired devices through the life of an installation, on any system. Nothing
// here starts SSH: the false manager of the services replaces it.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { type TestContext } from "node:test";
import { devicesBeside, doorsOf } from "../command/doors.ts";
import { readProgress } from "../server/storage/release.ts";
import { until } from "./release.fixture.ts";
import { newcomer } from "./setup.fixture.ts";
import { older } from "./two-services.fixture.ts";

type Newcomer = Awaited<ReturnType<typeof newcomer>>;
type On = Parameters<typeof newcomer>[1];

const origin = { DUCKY_PUBLIC_ORIGIN: "https://ducky.example.com" };
const port = "127.0.0.1:4190";
const script = (f: Newcomer) => join(f.ducky, "deploy/release.mjs");

// The script of a version from before the socket of the paired devices.
const beforeSocket = (f: Newcomer) =>
  older(f, [["await followTunnel(", "void ("]]);

async function works(done: Promise<{ ok: boolean; text: string }>) {
  const { ok, text } = await done;
  assert.ok(ok, text);
  return text;
}

// `remote:setup` refuses Linux, so a small script in the false home prepares the tunnel. `more`
// is what the owner added to the options of SSH.
async function prepare(f: Newcomer, remotePort?: string, more: string[] = []) {
  const file = join(f.root, "prepare.mjs");
  const at = (name: string) => JSON.stringify(join(f.ducky, "deploy", name));
  writeFileSync(
    file,
    `import { manager } from ${at("service.mjs")};
import { labels, readService } from ${at("services.mjs")};
import { endFor, writeTunnel } from ${at("tunnel.mjs")};
const change = (name, to) =>
  manager.write({ label: labels[name], keep: true, ...to(readService(name)) });
const port = ${JSON.stringify(remotePort)};
if (port)
  await change("server", (now) => ({ ...now, env: { ...now.env, DUCKY_REMOTE_PORT: port } }));
const { env } = readService("server");
await writeTunnel("user@server", endFor(${JSON.stringify(join(f.live, "current"))}, env));
const more = ${JSON.stringify(more)};
if (more.length)
  await change("tunnel", (now) => ({ ...now, args: now.args.toSpliced(4, 0, ...more) }));`,
  );
  await works(f.start(file, []).done);
}

async function installed(
  t: TestContext,
  on: On,
  how: Parameters<Newcomer["publish"]>[1] = {},
  more?: string[],
) {
  const f = await newcomer(t, on);
  f.publish("one", how);
  await works(f.setup([], origin));
  await prepare(f, how.port ? "4190" : undefined, more);
  await works(f.setup());
  const socket = devicesBeside(doorsOf(undefined, f.home).dashboard);
  return {
    ...{ f, socket },
    // Where the tunnel that runs ends, and not only what its file says.
    end() {
      try {
        const start = "127.0.0.1:4180:";
        return f
          .told("tunnel")
          .args.find((text: string) => text.startsWith(start))
          ?.slice(start.length);
      } catch {
        // It stops and starts.
      }
    },
    calls: () => f.calls().filter((call) => call.endsWith("tunnel")),
  };
}

const ask = (socketPath: string) =>
  new Promise<string>((done) => {
    request({ socketPath, agent: false }, async (response) => {
      let text = "";
      for await (const part of response) text += part;
      done(text);
    })
      .on("error", () => done(""))
      .end();
  });

async function answers(socket: string, version: string) {
  for (const end = Date.now() + 15_000; (await ask(socket)) !== version;) {
    assert.ok(Date.now() < end, `The socket never answered ${version}.`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

export async function comesBack(t: TestContext, on?: On) {
  const { calls, end, f, socket } = await installed(t, on);
  assert.equal(end(), socket);
  await answers(socket, "one");
  const before = calls();
  const file = join(f.root, "state/local.ducky.dashboard.pid");
  const pid = readFileSync(file, "utf8");
  process.kill(Number(pid), "SIGKILL");
  await until(() => ![pid, ""].includes(readFileSync(file, "utf8")));
  await answers(socket, "one");
  assert.deepEqual(calls(), before);

  // The socket is beside the database, so a setup with another one moves the tunnel too.
  const DUCKY_DB = join(f.home, "other.sqlite");
  await works(f.setup([], { DUCKY_DB }));
  const other = devicesBeside(doorsOf(DUCKY_DB, f.home).dashboard);
  assert.notEqual(other, socket);
  assert.equal(end(), other);
  await answers(other, "one");
}

export async function followsTheVersion(t: TestContext, on?: On) {
  const { end, f, socket } = await installed(t, on, { port: true });
  assert.equal(end(), port);
  f.publish("two");
  // That script does not know the socket, so the new version moves the tunnel itself.
  await works(f.start(beforeSocket(f), ["latest"]).done);
  await until(() => end() === socket);
  await answers(socket, "two");
  await works(f.start(script(f), ["rollback"]).done);
  assert.equal(end(), port);
  assert.equal(f.told("dashboard").env.DUCKY_REMOTE_PORT, "4190");
  await works(f.start(script(f), ["latest"]).done);
  assert.equal(end(), socket);
  assert.equal(readProgress(f.live)?.message, undefined);
}

export async function staysAfterAFailure(t: TestContext, on?: On) {
  const { calls, end, f } = await installed(t, on, { port: true });
  const before = calls();
  f.publish("two", { brokenPage: 'throw Error("broken");' });
  const failed = await f.start(script(f), [], { DUCKY_RELEASE_SECONDS: "8" })
    .done;
  assert.match(failed.text, /is live again/);
  assert.equal(await f.page(), "one");
  assert.equal(end(), port);
  assert.deepEqual(calls(), before);
}

export async function leavesAnother(t: TestContext, on?: On) {
  const more = ["-p", "2222"];
  const { calls, end, f, socket } = await installed(
    t,
    on,
    { port: true },
    more,
  );
  const file = f.plist("tunnel");
  const before = readFileSync(file, "utf8");
  const said = `The tunnel in ${file} is not as Ducky writes it, so it stays. To correct it, stop it now, give its option -R this value, then start it again: 127.0.0.1:4180:${socket}`;
  f.publish("two");
  await works(f.start(beforeSocket(f), ["latest"]).done);
  await until(() => readProgress(f.live)?.message === said);
  const back = await works(f.start(script(f), ["rollback"]).done);
  assert.doesNotMatch(back, /tunnel/);
  const again = await works(f.start(script(f), ["latest"]).done);
  assert.ok(again.includes(said), again);
  assert.equal(readProgress(f.live)?.message, said);
  // A setup does not start it at a port that Ducky does not hold.
  const earlier = calls();
  assert.ok((await works(f.setup())).includes(said));
  assert.deepEqual(calls(), earlier);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(end(), port);
}

export async function saysNothing(t: TestContext, on?: On) {
  const f = await newcomer(t, on);
  f.publish("one", { port: true });
  await works(f.setup());
  f.publish("two");
  const text = await works(f.start(script(f), []).done);
  assert.doesNotMatch(text, /tunnel/);
  assert.equal(readProgress(f.live)?.message, undefined);
  assert.equal(existsSync(f.plist("tunnel")), false);
  const { dashboard } = doorsOf(undefined, f.home);
  assert.ok(existsSync(dashboard));
  assert.equal(existsSync(devicesBeside(dashboard)), false);
}
