import "../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { doorsOf } from "../command/doors.ts";
import { pretendLinux, skip } from "./linux.fixture.ts";
import { freePort, newcomer } from "./setup.fixture.ts";
import { goesBackWithBoth, updatesFromOlder } from "./two-services.fixture.ts";

type Newcomer = Awaited<ReturnType<typeof newcomer>>;

const server = "local.ducky.server";
const dashboard = "local.ducky.dashboard";
const broken = 'throw Error("broken");';
const picky = 'if (env.DUCKY_ASANA_WORKSPACE === "bad") throw Error("broken");';

const units = (f: Newcomer) => join(f.home, ".config/systemd/user");
const wants = (f: Newcomer) => join(units(f), "default.target.wants");

// What the folders of systemd have of Ducky, also a link whose file is gone.
const left = (f: Newcomer) =>
  [units(f), wants(f)]
    .flatMap((path) => (existsSync(path) ? readdirSync(path) : []))
    .filter((name) => name.startsWith("local.ducky."));

function note(db: string, value?: string) {
  const open = new DatabaseSync(db);
  try {
    if (value) open.prepare("INSERT INTO note VALUES (?)").run(value);
    return open
      .prepare("SELECT value FROM note")
      .all()
      .map((row) => row.value);
  } finally {
    open.close();
  }
}

const release = (f: Newcomer, ...args: string[]) =>
  f.start(join(f.ducky, "deploy/release.mjs"), args).done;

async function installed(t: Parameters<typeof newcomer>[0], how = {}) {
  const f = await newcomer(t, pretendLinux);
  const one = f.publish("one", how);
  const done = await f.setup();
  assert.ok(done.ok, done.text);
  return { ...f, one };
}

describe("setup on Linux", { concurrency: 6, skip }, () => {
  test("A first setup installs a service that starts with the computer, and a second one repairs it", async (t) => {
    const f = await newcomer(t, pretendLinux);
    const one = f.publish("one");
    const secret = { ASANA_ACCESS_TOKEN: "sample-token" };
    const first = await f.setup([], { ...secret, SHELL: "/bin/bash" });
    assert.ok(first.ok, first.text);
    assert.match(
      first.text,
      new RegExp(
        `Ducky is ready at http://127\\.0\\.0\\.1:${f.env.DUCKY_PORT}/\nAdd this line to ~/\\.bashrc, then .*\\.local/bin.*\n$`,
      ),
    );
    assert.equal(f.terminal(), "one");
    const commands = join(f.live, "projects-command");
    assert.deepEqual([await f.page(), f.current()], ["one", one]);
    assert.deepEqual(
      f.calls(),
      [server, dashboard].flatMap((name) => [
        "daemon-reload",
        ...["enable", "start"].map((word) => `${word} ${name}`),
      ]),
    );
    assert.deepEqual(f.service("dashboard").env, {
      DUCKY_PORT: f.env.DUCKY_PORT,
      DUCKY_DASHBOARD_SOCKET: doorsOf(undefined, f.home).dashboard,
    });
    assert.ok(lstatSync(join(wants(f), server + ".service")).isSymbolicLink());
    const file = f.plist("server");
    assert.doesNotMatch(readFileSync(file, "utf8"), /ASANA_|sample-token/);
    // Its first process is the server, because systemd stops only that one.
    assert.deepEqual(f.service().args, [
      process.execPath,
      ...["--import", "tsx", "--import", "./server/says.ts"],
      "server/index.ts",
    ]);
    for (const path of [
      ...[file, join(f.live, "server.log"), join(f.live, "services")],
    ])
      assert.equal(statSync(path).mode & 0o777, 0o600, path);
    assert.equal(statSync(f.live).mode & 0o777, 0o700);

    note(join(f.live, "projects.sqlite"), "kept");
    f.publish("two");
    rmSync(commands, { recursive: true });
    const own = join(f.home, ".local/bin");
    const again = await f.start(join(f.ducky, "deploy/setup.mjs"), [], {
      ...{ DUCKY_PORT: undefined, DUCKY_ASANA_WORKSPACE: "7" },
      PATH: `${f.env.PATH}:${own}`,
    }).done;
    assert.ok(again.ok, again.text);
    assert.match(again.text, /Ducky is ready at \S+\n$/);
    assert.equal(f.terminal(), "one");
    assert.match(again.text, /Kept from the old service: DUCKY_PORT\n/);
    const { DUCKY_PORT, DUCKY_ASANA_WORKSPACE } = f.told("server").env;
    assert.deepEqual(
      [DUCKY_PORT, DUCKY_ASANA_WORKSPACE],
      [f.env.DUCKY_PORT, "7"],
    );
    // The same version, started again.
    assert.deepEqual(f.starts(), ["one", "one"]);
    assert.deepEqual(note(join(f.live, "projects.sqlite")), ["kept"]);
  });

  test("With zsh, the owner reads the file of zsh", async (t) => {
    const f = await newcomer(t, pretendLinux);
    f.publish("one");
    const done = await f.setup([], { SHELL: "/usr/bin/zsh" });
    assert.ok(done.ok, done.text);
    assert.match(done.text, /\nAdd this line to ~\/\.zshrc, then .*\n$/);
  });

  test("Another port is checked before Ducky stops", async (t) => {
    const f = await installed(t);
    const busy = createServer().listen(0, "127.0.0.1");
    await once(busy, "listening");
    t.after(() => busy.close());
    const { port } = busy.address() as { port: number };
    const refused = await f.setup([], { DUCKY_PORT: String(port) });
    assert.equal(refused.ok, false);
    assert.match(refused.text, /^Another program uses the port \d+\./);
    assert.deepEqual(f.starts(), ["one"]);
    const free = String(await freePort());
    const moved = await f.setup([], { DUCKY_PORT: free });
    assert.ok(moved.ok, moved.text);
    assert.equal(await f.page(free), "one");
  });

  test("An update, a return and a broken version work as on a Mac", async (t) => {
    const f = await installed(t);
    const two = f.publish("two");
    const words = join(f.root, "words");
    f.script("npm", `echo "$1 $DUCKY_WORDS" >>'${words}'`);
    const updated = await release(f, "latest");
    // The page is built with the words of a computer that is not a Mac.
    assert.match(readFileSync(words, "utf8"), /^run computer$/m);
    assert.ok(updated.ok, updated.text);
    assert.deepEqual([await f.page(), f.current()], ["two", two]);
    assert.deepEqual(readdirSync(join(f.live, "backups")), [
      `release-${f.one}.sqlite`,
    ]);

    f.publish("three", { broken });
    const failed = await f.start(join(f.ducky, "deploy/release.mjs"), [], {
      DUCKY_RELEASE_SECONDS: "8",
    }).done;
    assert.equal(failed.ok, false);
    assert.match(failed.text, /does not answer.* is live again/);
    assert.deepEqual([await f.page(), f.current()], ["two", two]);

    const back = await release(f, "rollback");
    assert.ok(back.ok, back.text);
    assert.deepEqual([await f.page(), f.current()], ["one", f.one]);
  });

  test("An older version updates to one with a dashboard, and comes back", async (t) => {
    const f = await updatesFromOlder(t, pretendLinux);
    // The unit of the server, and its start with the computer.
    assert.equal(left(f).length, 2);
  });

  test("A version whose page does not start goes back with both services", (t) =>
    goesBackWithBoth(t, pretendLinux));

  test("What a release prints and saves has no word of a Mac", async (t) => {
    const f = await installed(t);
    const script = join(f.ducky, "deploy/release.mjs");
    const never = /\bMac\b|macOS/;
    const said = async (args: string[], how: { ok: boolean; says: RegExp }) => {
      const { ok, text } = await f.start(script, args).done;
      assert.equal(ok, how.ok, text);
      assert.match(text, how.says);
      assert.doesNotMatch(text, never);
      return JSON.parse(readFileSync(join(f.live, "update.json"), "utf8"));
    };
    const saved = () =>
      readFileSync(join(f.live, "update.log"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).message);

    // Another repository, whose code could do anything here.
    const settings = join(f.live, "settings.json");
    writeFileSync(settings, '{"updates":{"repository":"sample/other"}}');
    const current = join(f.live, "releases", f.one, "package.json");
    writeFileSync(
      current,
      '{"type":"module","repository":"github:sample/first"}',
    );
    await said(["latest"], {
      ok: false,
      says: /It can run any code on this computer\. Nothing changed/,
    });
    rmSync(settings);
    writeFileSync(current, '{"type":"module"}');

    // The files of the services and of the gateway are those of another version.
    writeFileSync(join(f.live, "services"), "0".repeat(40));
    await said(["latest"], {
      ok: false,
      says: /changes the services of Ducky\. Nothing changed\. Run these commands[^]*\nnpm run setup\n/,
    });
    rmSync(join(f.live, "services"));
    const gateway = join(f.live, "releases", f.one, "deploy/gateway");
    writeFileSync(join(gateway, "gateway.conf"), "older");
    f.publish("two", { broken });
    const after = await said(["latest"], {
      ok: false,
      says: /remote:setup -- gateway\n[^]*does not answer[^]*is live again/,
    });
    assert.equal(after.step, "failed");
    assert.match(after.message, /does not answer/);
    assert.doesNotMatch(after.message, never);
    assert.ok(saved().length);
    for (const message of saved()) assert.doesNotMatch(message, never);

    const three = f.publish("three");
    await said(["latest"], { ok: true, says: /is live\.\n$/ });
    assert.equal(f.current(), three);
    // The version of before has other services than those of today.
    writeFileSync(join(f.live, "services"), "0".repeat(40));
    await said(["rollback"], {
      ok: true,
      says: /made for another version of the services of Ducky\./,
    });
  });

  test("A failed first setup leaves nothing running, and nothing that starts later", async (t) => {
    const f = await newcomer(t, pretendLinux);
    f.publish("one", { broken });
    const failed = await f.setup([], { DUCKY_RELEASE_SECONDS: "4" });
    assert.equal(failed.ok, false);
    assert.match(failed.text, /nothing stays running/);
    assert.deepEqual([f.loaded(), left(f), f.current()], [[], [], undefined]);
    assert.equal(f.terminal(), undefined);
    assert.ok(!existsSync(join(f.live, "projects-command")));
    f.publish("two");
    const next = await f.setup();
    assert.ok(next.ok, next.text);
    assert.equal(await f.page(), "two");
  });

  test("A failed repair puts the old service back", async (t) => {
    const f = await installed(t, { broken: picky });
    const before = readFileSync(f.plist("server"), "utf8");
    const bad = { DUCKY_ASANA_WORKSPACE: "bad", DUCKY_RELEASE_SECONDS: "20" };
    const failed = await f.setup([], bad);
    assert.equal(failed.ok, false);
    assert.match(failed.text, /runs again with the old service/);
    assert.equal(readFileSync(f.plist("server"), "utf8"), before);
    assert.equal(await f.page(), "one");
  });

  test("While a launch is sent, a repair and a removal stop nothing", async (t) => {
    const f = await installed(t, { sending: 1 });
    const file = readFileSync(f.plist("server"), "utf8");
    // The port of the process that runs, and not the one of the new file, is asked.
    for (const more of [
      { DUCKY_ASANA_WORKSPACE: "7" },
      { DUCKY_PORT: String(await freePort()) },
    ]) {
      const refused = await f.setup([], more);
      assert.equal(refused.ok, false);
      assert.match(refused.text, /did not finish[^]*still runs as before/);
      assert.equal(readFileSync(f.plist("server"), "utf8"), file);
    }
    const refused = await f.setup(["remove"]);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /nothing was removed/);
    assert.deepEqual([await f.page(), f.starts()], ["one", ["one"]]);
    assert.equal(left(f).length, 4);
  });

  test("A removal keeps the data, and leaves nothing for systemd", async (t) => {
    const f = await installed(t);
    const db = join(f.live, "projects.sqlite");
    note(db, "kept");
    // Another program of the same folder stays.
    const other = join(f.home, ".local/bin/other");
    writeFileSync(other, "");
    const removed = await f.setup(["remove"]);
    assert.ok(removed.ok, removed.text);
    assert.match(
      removed.text,
      /still start with the computer\. To change this: loginctl disable-linger\n$/,
    );
    assert.ok(removed.text.includes(f.live));
    assert.deepEqual([f.loaded(), left(f)], [[], []]);
    assert.equal(f.terminal(), undefined);
    assert.ok(!existsSync(join(f.live, "projects-command")));
    assert.ok(existsSync(other));
    assert.equal(f.calls().at(-1), "daemon-reload");
    assert.deepEqual([f.current(), note(db)], [f.one, ["kept"]]);
    const calls = f.calls().length;
    const again = await f.setup(["remove"]);
    assert.ok(again.ok);
    assert.match(again.text, /^Nothing is installed\.\n/);
    assert.equal(f.calls().length, calls);
    const back = await f.setup();
    assert.ok(back.ok, back.text);
    assert.deepEqual([await f.page(), note(db)], ["one", ["kept"]]);
  });

  test("Everything that is missing is named at once, and nothing changes", async (t) => {
    const f = await newcomer(t, pretendLinux);
    f.publish("one");
    f.script("loginctl", "echo no");
    for (const name of ["git", "gh", "paseo"]) rmSync(join(f.bin, name));
    const all = await f.setup();
    assert.equal(all.ok, false);
    const lines = all.text.trim().split("\n");
    for (const [i, expected] of [
      /^Ducky cannot start before you sign in\. Run: loginctl enable-linger\. .*run: sudo loginctl enable-linger \S+$/,
      /^Git 2\.41 or later is needed\. Install it with: sudo apt install git$/,
      /gh is needed/,
      /^Paseo or Orca is needed, with its command paseo or orca-ide\./,
      /^Nothing changed\.$/,
    ].entries())
      assert.match(lines[i], expected);
    assert.equal(lines.length, 5);
    f.script("paseo", "exit 0");
    rmSync(join(f.bin, "claude"));
    assert.match((await f.setup()).text, /^Claude Code or Codex is needed/m);
    // Without the services of the account, nobody can say what runs.
    f.tool("systemctl", "#!/bin/sh\nexit 1\n");
    assert.match(
      (await f.setup()).text,
      /^The services of your account do not answer\. Sign in/,
    );
    assert.equal(existsSync(f.live), false);
    assert.equal(existsSync(join(f.home, ".config")), false);
    assert.deepEqual(f.calls(), []);
  });

  test("Without an agent tool, the setup goes on and says where agents can work", async (t) => {
    const f = await newcomer(t, pretendLinux);
    f.publish("one");
    for (const name of ["paseo", "claude"]) rmSync(join(f.bin, name));
    const done = await f.setup();
    assert.ok(done.ok, done.text);
    assert.match(
      done.text,
      /^No agent tool is on this computer, so agents can only work on other computers\.\n/,
    );
    assert.equal(await f.page(), "one");
  });

  test("Another Linux is refused and nothing changes, but what is there can go", async (t) => {
    const f = await installed(t);
    const on = (release: string) => {
      const file = join(f.root, "system.mjs");
      writeFileSync(
        file,
        `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { readFileSync } = fs;
fs.readFileSync = (path, ...more) => path === "/etc/os-release" ? ${JSON.stringify(release)} : readFileSync(path, ...more);
syncBuiltinESMExports();`,
      );
      return { NODE_OPTIONS: "--import=" + file };
    };
    const calls = f.calls();
    const unit = readFileSync(f.plist("server"), "utf8");
    for (const release of [
      'ID=debian\nVERSION_ID="13"\n',
      'ID=ubuntu\nVERSION_ID="22.04"\n',
    ]) {
      const { ok, text } = await f.setup([], on(release));
      assert.deepEqual(
        [ok, text],
        [
          false,
          "Ducky works only on macOS and on Ubuntu 24.04 or later. Nothing changed.\n",
        ],
      );
    }
    assert.deepEqual(f.calls(), calls);
    assert.equal(readFileSync(f.plist("server"), "utf8"), unit);
    assert.equal(await f.page(), "one");
    const removed = await f.setup(["remove"], on("ID=debian\n"));
    assert.ok(removed.ok, removed.text);
    assert.deepEqual([f.loaded(), left(f)], [[], []]);
  });

  test("Orca is found by the name that it has on Linux, and never the screen reader", async (t) => {
    const f = await newcomer(t, pretendLinux);
    f.publish("one");
    rmSync(join(f.bin, "paseo"));
    const refused = /^Paseo or Orca is needed/;
    const reader = "/usr/bin/orca";
    // The setup sees a program there, also where this computer has none.
    const preload = join(f.root, "reader.mjs");
    writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { accessSync, realpathSync, statSync } = fs;
const at = (path) => path === "${f.bin}/orca" ? "${process.execPath}" : path;
Object.assign(fs, {
  accessSync: (path, ...more) => accessSync(at(path), ...more),
  statSync: (path, ...more) => statSync(at(path), ...more),
  realpathSync: Object.assign((path, ...more) => path === "${f.bin}/orca" ? "${reader}" : realpathSync(path, ...more), realpathSync),
});
syncBuiltinESMExports();`,
    );
    const seen = { NODE_OPTIONS: "--import=" + preload };
    assert.match((await f.setup([], seen)).text, refused);
    const named = { ...seen, ORCA_CLI_COMMAND: "orca" };
    assert.match((await f.setup([], named)).text, refused);

    const own = join(f.home, ".local/bin/orca-ide");
    mkdirSync(join(own, ".."), { recursive: true });
    writeFileSync(own, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const done = await f.setup([], seen);
    assert.ok(done.ok, done.text);
    assert.equal(f.service().env.ORCA_CLI_COMMAND, own);
    // The choice of the owner stays.
    f.script("orca-ide", "exit 0");
    assert.ok((await f.setup()).ok);
    assert.equal(f.service().env.ORCA_CLI_COMMAND, own);
    const chosen = join(f.bin, "orca-ide");
    assert.ok((await f.setup([], { ORCA_CLI_COMMAND: chosen })).ok);
    assert.equal(f.service().env.ORCA_CLI_COMMAND, chosen);
  });

  test("The access from other devices is refused before anything is read", async (t) => {
    const f = await newcomer(t, pretendLinux);
    for (const args of [
      [],
      ["gateway"],
      ["https://ducky.example.com", "user@server"],
    ]) {
      const { ok, text } = await f.start(
        join(f.ducky, "deploy/remote.mjs"),
        args,
      ).done;
      assert.deepEqual(
        [ok, text],
        [
          false,
          "The access from other devices works only on macOS for now. Nothing changed.\n",
        ],
      );
    }
    assert.deepEqual(readdirSync(f.home), []);
  });

  test("The fixture never lets a test reach the real systemd", async (t) => {
    const f = await pretendLinux(t);
    const other = join(f.root, "other");
    mkdirSync(other);
    symlinkSync(process.execPath, join(other, "systemctl"));
    assert.throws(
      () => f.start("x.mjs", [], { PATH: `${other}:${f.bin}` }),
      /the real systemctl/,
    );
    rmSync(join(f.bin, "loginctl"));
    assert.throws(() => f.start("x.mjs", []), /the real loginctl/);
  });
});
