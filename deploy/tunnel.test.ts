import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { folder } from "../testing/folder.ts";
import { manager } from "./service.mjs";
import { labels } from "./services.mjs";
import { endFor, followTunnel } from "./tunnel.mjs";

// Two versions: one from before the socket, and one with it.
function versions() {
  const before = folder("before");
  const now = folder("now");
  mkdirSync(join(now, "command/dashboard"), { recursive: true });
  writeFileSync(join(now, "command/dashboard/devices.ts"), "");
  return { before, now };
}

const failure =
  "The tunnel of the paired devices could not change. To try again: npm run setup";

function home(t: TestContext) {
  const path = folder("home");
  const { HOME } = process.env;
  t.after(() => Object.assign(process.env, { HOME }));
  process.env.HOME = path;
  return path;
}

test("The tunnel ends at what the version opens", () => {
  const { before, now } = versions();
  const own = { DUCKY_DB: "/data/a.sqlite" };
  const other = { ...own, DUCKY_REMOTE_PORT: "4190" };
  const socket = "/data/a.sqlite-door/devices.sock";
  for (const [version, env, end] of [
    [now, own, socket],
    [now, other, socket],
    [before, own, "127.0.0.1:4180"],
    [before, other, "127.0.0.1:4190"],
    // The next setup installs a version with the socket.
    [join(now, "gone"), other, socket],
  ] as const)
    assert.equal(endFor(version, env), end);
  const at = (DUCKY_DB: string) => endFor(now, { DUCKY_DB });
  const short = /^\/tmp\/ducky-\d+-[0-9a-f]{16}\/devices\.sock$/;
  assert.match(at("/" + "a".repeat(100)), short);
  // SSH would replace this variable.
  assert.match(at("/data/${HOME}/a"), short);
  assert.notEqual(at("/data/${HOME}/a"), at("/data/${HOME}/b"));
  assert.equal(at("/data/$HOME/{a}"), "/data/$HOME/{a}-door/devices.sock");
  // As SSH has to read it.
  assert.equal(
    at("/my data/a:b%h\\c"),
    "/my data/a\\:b%%h\\\\c-door/devices.sock",
  );
});

test("Without a service for the tunnel, each change of its end is said once", async (t) => {
  const at = home(t);
  const { before, now } = versions();
  const env = {
    ...{ DUCKY_DB: "/data/a.sqlite" },
    DUCKY_PUBLIC_ORIGIN: "https://ducky.example.com",
  };
  const said = (end: string) =>
    `Ducky has no service for the tunnel of the paired devices. If you have your own, stop it now, give its option -R this value, then start it again: 127.0.0.1:4180:${end}`;
  const socket = said("/data/a.sqlite-door/devices.sock");
  const update = { before, version: now, env };
  // Each list is one installation, from its first version with this rule.
  for (const steps of [
    [
      [update, socket],
      // A restart, whose link to the version before is still the old one.
      [update, undefined],
      [{ before: now, version: now, env }, undefined],
      [{ before: now, version: before, env }, said("127.0.0.1:4180")],
      [update, socket],
    ],
    [[{ before: now, version: now, env }, undefined]],
    [[{ version: now, env }, undefined]],
    [[{ before, version: now, env: {} }, undefined]],
  ] as const) {
    rmSync(join(at, ".ducky"), { recursive: true, force: true });
    mkdirSync(join(at, ".ducky"));
    for (const [given, sentence] of steps)
      assert.equal(await followTunnel(given), sentence);
  }
});

test("A service that nobody can read is a failure that the owner sees", async (t) => {
  home(t);
  const file = manager!.fileOf(labels.tunnel);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "private");
  const { now } = versions();
  assert.equal(await followTunnel({ version: now, env: {} }), failure);
});

const skip = process.platform !== "linux" && "systemd exists only on Linux";

test(
  "A tunnel that cannot be written stays stopped, because its old port is open to others",
  { skip },
  async (t) => {
    const at = home(t);
    const calls = join(at, "calls");
    // A service that runs until its stop.
    writeFileSync(
      join(at, "systemctl"),
      `#!/bin/sh
echo "$2" >>'${calls}'
case "$2" in
  stop) : >'${at}/stopped' ;;
  show) [ -e '${at}/stopped' ] && echo ActiveState=inactive || echo ActiveState=active ;;
esac
`,
      { mode: 0o755 },
    );
    // Its key is there already.
    mkdirSync(join(at, ".ssh"));
    for (const name of ["ducky_tunnel", "ducky_tunnel.pub"])
      writeFileSync(join(at, ".ssh", name), "sample");
    const file = manager!.fileOf(labels.tunnel);
    const from = JSON.stringify(new URL("tunnel.mjs", import.meta.url).href);
    const { now } = versions();
    // The module reads the home once, so it needs a process of its own. The draft of the file
    // cannot take the place of a folder.
    const code = `import { mkdirSync, rmdirSync } from "node:fs";
import { followTunnel, writeTunnel } from ${from};
await writeTunnel("user@server", "127.0.0.1:4190");
mkdirSync(${JSON.stringify(file + ".new")});
const given = { version: ${JSON.stringify(now)}, env: { DUCKY_DB: "/data/a.sqlite" } };
const said = [await followTunnel(given)];
rmdirSync(${JSON.stringify(file + ".new")});
// It is still stopped.
said.push(await followTunnel(given) ?? "nothing");
process.stdout.write(said.join("\\n"));`;
    const said = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", code],
      { env: { HOME: at, PATH: at + ":/usr/bin:/bin" }, encoding: "utf8" },
    );
    assert.equal(said, failure + "\nnothing");
    const did = readFileSync(calls, "utf8").match(/^(start|stop)$/gm);
    assert.deepEqual(did, ["stop"]);
    assert.match(
      readFileSync(file, "utf8"),
      /127\.0\.0\.1:4180:\/data\/a\.sqlite-door\/devices\.sock/,
    );
  },
);
