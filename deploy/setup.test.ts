import "../testing/setup.ts";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { gitId, lockReleases } from "../server/storage/release.ts";
import { skip, until } from "./release.fixture.ts";
import { freePort, newcomer, worktree } from "./setup.fixture.ts";
import { goesBackWithBoth, updatesFromOlder } from "./two-services.fixture.ts";

type Newcomer = Awaited<ReturnType<typeof newcomer>>;

const [dashboard, server] = ["local.ducky.dashboard", "local.ducky.server"];
const labels = [dashboard, server, "local.ducky.tunnel"];
const broken = 'throw Error("broken");';
// Works, except with this value of a variable.
const picky = 'if (env.DUCKY_ASANA_WORKSPACE === "bad") throw Error("broken");';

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

async function isFree(port: string) {
  const probe = createServer().listen(Number(port), "127.0.0.1");
  try {
    await once(probe, "listening");
    return true;
  } catch {
    return false;
  } finally {
    probe.close();
  }
}

// Nothing of an installation, but its data.
async function isGone(f: Newcomer) {
  assert.deepEqual(f.loaded(), []);
  assert.ok(await isFree(f.env.DUCKY_PORT!));
}

describe("setup", { concurrency: 6, skip }, () => {
  test("A first setup installs the latest version, and a second one repairs it", async (t) => {
    const f = await newcomer(t);
    const one = f.publish("one");
    rmSync(join(f.ducky, "node_modules"));
    const secret = { ASANA_ACCESS_TOKEN: "sample-token", ASANA_OTHER: "2" };
    const first = await f.setup([], { ...secret, SHELL: "/bin/zsh" });
    assert.ok(first.ok, first.text);
    const port = f.env.DUCKY_PORT;
    assert.match(
      first.text,
      new RegExp(
        `Ducky is ready at http://127\\.0\\.0\\.1:${port}/\nAdd this line to ~/\\.zshrc, then .*\n$`,
      ),
    );
    assert.equal(f.terminal(), "one");
    assert.equal(await f.page(), "one");
    assert.equal(f.current(), one);
    // Here, and then in the version.
    assert.deepEqual(
      f.npm().map((call) => call.split(" --")[0]),
      ["ci", "ci", "run build", "prune"],
    );
    const db = join(f.live, "projects.sqlite");
    note(db, "kept");
    const file = readFileSync(f.plist("server"), "utf8");
    assert.doesNotMatch(file, /ASANA_|sample-token/);
    assert.equal(statSync(f.plist("server")).mode & 0o777, 0o600);
    assert.equal(
      readFileSync(join(f.live, "services"), "utf8"),
      gitId(join(worktree, "deploy/mac-services.mjs")),
    );

    // The variables of the old file stay, and the ones of today win.
    writeFileSync(
      f.plist("server"),
      file.replace(
        "<key>PATH</key>",
        "<key>DUCKY_REPOSITORY</key><string>/private</string><key>ASANA_OLD</key><string>1</string><key>PATH</key>",
      ),
    );
    f.publish("two");
    const { DUCKY_PORT, ...env } = f.env;
    writeFileSync(join(f.ducky, ".env"), "DUCKY_ASANA_WORKSPACE=7\n");
    const again = await f.start(join(f.ducky, "deploy/setup.mjs"), [], {
      ...{ DUCKY_PORT: undefined, SHELL: "/bin/bash" },
    }).done;
    assert.ok(again.ok, again.text);
    assert.match(
      again.text,
      /\nAdd this line to ~\/\.bash_profile, then .*\n$/,
    );
    assert.match(
      again.text,
      /Kept from the old service: DUCKY_PORT, DUCKY_REPOSITORY\n/,
    );
    assert.doesNotMatch(again.text, /\/private/);
    const { PATH, ...variables } = f.service().EnvironmentVariables;
    assert.deepEqual(variables, {
      ...{ DUCKY_PORT, DUCKY_REPOSITORY: "/private" },
      DUCKY_ASANA_WORKSPACE: "7",
    });
    assert.equal(PATH, env.PATH);
    // The same version, started again.
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.starts(), ["one", "one"]);
    assert.deepEqual(note(db), ["kept"]);
  });

  test("Everything that is missing is named at once, and nothing changes", async (t) => {
    const f = await newcomer(t);
    f.publish("one");
    const busy = createServer().listen(Number(f.env.DUCKY_PORT), "127.0.0.1");
    await once(busy, "listening");
    t.after(() => busy.close());
    const only = { PATH: f.bin };
    for (const name of ["git", "gh", "paseo"]) rmSync(join(f.bin, name));
    f.script("sw_vers", "echo 13.4.1");
    const all = await f.setup([], only);
    assert.equal(all.ok, false);
    const lines = all.text.trim().split("\n");
    for (const [i, expected] of [
      /^macOS 13\.5 or later/,
      /^Git 2\.41 .*xcode-select --install/,
      /gh is needed.*cli\.github\.com.*gh auth login/,
      /^Paseo or Orca/,
      /^Another program uses the port \d+\..*DUCKY_PORT/,
      /^Nothing changed\.$/,
    ].entries())
      assert.match(lines[i], expected);
    assert.equal(lines.length, 6);

    // Each one alone, with its own words.
    busy.close();
    f.script("sw_vers", "echo 26.0");
    f.script("orca-own", "exit 0");
    f.script("git", 'echo "git version 2.39.5 (Apple Git-154)"');
    f.script("gh", '[ "$1" = --version ]');
    const some = await f.setup([], { ...only, ORCA_CLI_COMMAND: "orca-own" });
    assert.match(
      some.text,
      /^Git 2\.41[^\n]*\n[^\n]*not signed in[^\n]*\nNothing changed\.\n$/,
    );

    // The Git of Apple is not started, because it would open a window.
    rmSync(join(f.bin, "git"));
    f.script("xcode-select", "exit 2");
    f.script("gh", "exit 0");
    f.script("paseo", "exit 0");
    assert.match((await f.setup()).text, /^Git 2\.41[^\n]*\nNothing changed/);
    assert.equal(existsSync(f.live), false);
    assert.equal(existsSync(join(f.home, "Library")), false);
    assert.deepEqual(f.calls(), []);
  });

  test("Another system or an old Node is refused", async (t) => {
    const f = await newcomer(t);
    const given = async (name: string, code: string, args: string[] = []) => {
      const file = join(f.root, name + ".mjs");
      writeFileSync(file, code);
      return f.setup(args, { NODE_OPTIONS: "--import=" + file });
    };
    const windows =
      'Object.defineProperty(process, "platform", { value: "win32" })';
    for (const args of [[], ["remove"]]) {
      const { ok, text } = await given("windows", windows, args);
      assert.deepEqual(
        [ok, text],
        [
          false,
          "Ducky works only on macOS and on Ubuntu 24.04 or later. Nothing changed.\n",
        ],
      );
    }
    const old = await given(
      "old",
      'Object.defineProperty(process, "versions", { value: { ...process.versions, node: "18.20.0" } }); delete process.loadEnvFile',
    );
    assert.equal(old.ok, false);
    assert.match(
      old.text,
      /^Node\.js 24\S* or later is needed, and this is 18\.20\.0/,
    );
    const wrong = await f.setup(["restart"]);
    assert.equal(wrong.ok, false);
    assert.match(wrong.text, /^Usage/);
    assert.equal(existsSync(f.live), false);
  });

  for (const [what, old] of [
    ["", undefined],
    [", puts the service of before back", "<old service>"],
  ] as const)
    test(`A failed first setup leaves nothing running${what}, and the next one takes a newer version`, async (t) => {
      const f = await newcomer(t);
      const file = f.plist("server");
      if (old) {
        mkdirSync(join(file, ".."), { recursive: true });
        writeFileSync(
          file,
          '<?xml version="1.0"?><plist version="1.0"><dict><key>EnvironmentVariables</key><dict/></dict></plist>',
        );
      }
      const before = old && readFileSync(file, "utf8");
      f.publish("one", {
        broken: `new DatabaseSync(env.HOME + "/.ducky/projects.sqlite").exec("CREATE TABLE IF NOT EXISTS note (value TEXT)"); ${broken}`,
      });
      const failed = await f.setup([], { DUCKY_RELEASE_SECONDS: "4" });
      assert.equal(failed.ok, false);
      assert.match(failed.text, /nothing stays running/);
      await isGone(f);
      assert.equal(f.terminal(), undefined);
      assert.equal(existsSync(join(f.live, "current")), false);
      assert.equal(
        existsSync(file) ? readFileSync(file, "utf8") : undefined,
        before,
      );
      note(join(f.live, "projects.sqlite"), "kept");
      // One start of the service, and no restart after it.
      assert.deepEqual(f.calls(), [
        ...["bootstrap " + server, "bootstrap " + dashboard],
        ...["bootout " + dashboard, "bootout " + server],
      ]);

      const two = f.publish("two");
      const next = await f.setup();
      assert.ok(next.ok, next.text);
      assert.deepEqual([f.current(), await f.page()], [two, "two"]);
      assert.deepEqual(note(join(f.live, "projects.sqlite")), ["kept"]);
    });

  test("A first setup that was killed is not one to repair", async (t) => {
    const f = await newcomer(t);
    f.publish("one", {
      broken: "await new Promise((r) => setTimeout(r, 60_000));",
    });
    const killed = f.starting();
    await until(() => f.starts().length > 0);
    killed.stop();
    await killed.done;
    assert.ok(f.loaded().includes(server));
    const two = f.publish("two");
    const next = await f.setup();
    assert.ok(next.ok, next.text);
    assert.deepEqual([f.current(), await f.page()], [two, "two"]);
  });

  test("A failed repair puts the old service back", async (t) => {
    const f = await newcomer(t);
    f.publish("one", { broken: picky });
    assert.ok((await f.setup()).ok);
    const before = readFileSync(f.plist("server"), "utf8");
    // The old service needs its time to start again, also on a busy Mac. The bad one ends
    // much earlier, because its process stops.
    const bad = { DUCKY_ASANA_WORKSPACE: "bad", DUCKY_RELEASE_SECONDS: "60" };
    const failed = await f.setup([], bad);
    assert.equal(failed.ok, false);
    assert.match(failed.text, /runs again with the old service/);
    assert.equal(readFileSync(f.plist("server"), "utf8"), before);
    assert.equal(await f.page(), "one");

    // A file that nobody can read has variables that would be lost.
    writeFileSync(f.plist("server"), "<plist");
    const unread = await f.setup();
    assert.equal(unread.ok, false);
    assert.match(unread.text, /cannot read .*Nothing changed/);
    assert.equal(readFileSync(f.plist("server"), "utf8"), "<plist");
    assert.equal(await f.page(), "one");
  });

  test("A repair during a launch stops nothing, also with another port", async (t) => {
    const f = await newcomer(t);
    f.publish("one", { sending: 1 });
    assert.ok((await f.setup()).ok);
    const file = readFileSync(f.plist("server"), "utf8");
    for (const more of [
      { DUCKY_ASANA_WORKSPACE: "7" },
      { DUCKY_PORT: String(await freePort()) },
    ]) {
      const refused = await f.setup([], more);
      assert.equal(refused.ok, false);
      assert.match(
        refused.text,
        /did not finish[^]*Ducky still runs as before/,
      );
      assert.doesNotMatch(refused.text, /failed/);
      assert.equal(readFileSync(f.plist("server"), "utf8"), file);
    }
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.starts(), ["one"]);
    assert.deepEqual(f.calls(), [
      ...["bootstrap " + server, "bootstrap " + dashboard],
    ]);
  });

  test("Another port is checked before Ducky stops", async (t) => {
    const f = await newcomer(t);
    f.publish("one");
    assert.ok((await f.setup()).ok);
    const file = readFileSync(f.plist("server"), "utf8");
    const busy = createServer().listen(0, "127.0.0.1");
    await once(busy, "listening");
    t.after(() => busy.close());
    const { port } = busy.address() as { port: number };
    const refused = await f.setup([], { DUCKY_PORT: String(port) });
    assert.equal(refused.ok, false);
    assert.match(
      refused.text,
      /^Another program uses the port \d+\.[^\n]*\nNothing changed\.\n$/,
    );
    assert.equal(readFileSync(f.plist("server"), "utf8"), file);
    assert.deepEqual(f.starts(), ["one"]);
    const free = String(await freePort());
    const moved = await f.setup([], { DUCKY_PORT: free });
    assert.ok(moved.ok, moved.text);
    assert.equal(await f.page(free), "one");
  });

  test("The tunnel follows another port for the paired devices", async (t) => {
    const f = await newcomer(t);
    f.publish("one");
    assert.ok((await f.setup()).ok);
    const remote = ["https://ducky.example.com", "user@server"];
    const prepared = await f.start(join(f.ducky, "deploy/remote.mjs"), remote)
      .done;
    assert.ok(prepared.ok, prepared.text);
    const forward = (port: string) => [
      "127.0.0.1:4180:127.0.0.1:" + port,
      "user@server",
    ];
    // What the owner added stays while the port does.
    const file = f.plist("tunnel");
    const own = readFileSync(file, "utf8").replace("=8<", "=9<");
    writeFileSync(file, own);
    for (const port of ["4180", "4190"]) {
      const done = await f.setup([], { DUCKY_REMOTE_PORT: port });
      assert.ok(done.ok, done.text);
      // What runs, and not only what the file says.
      assert.deepEqual(f.told("tunnel").args.slice(-2), forward(port));
      assert.equal(f.told("server").env.DUCKY_REMOTE_PORT, port);
      assert.equal(readFileSync(file, "utf8") === own, port === "4180");
    }
    assert.deepEqual(f.loaded().sort(), labels);
  });

  test("An older version updates to one with a dashboard, and comes back", async (t) => {
    await updatesFromOlder(t);
  });

  test("A version whose page does not start goes back with both services", (t) =>
    goesBackWithBoth(t));

  test("Nothing changes during an update", async (t) => {
    const f = await newcomer(t);
    f.publish("one");
    assert.ok((await f.setup()).ok);
    const before = [readFileSync(f.plist("server"), "utf8"), ...f.calls()];
    const lock = lockReleases(f.live);
    for (const args of [[], ["remove"], ["launcher", "asana", "public"]]) {
      const refused = await f.setup(args, { DUCKY_ASANA_WORKSPACE: "7" });
      assert.equal(refused.ok, false);
      assert.match(refused.text, /^An update is running\. Nothing changed\.$/m);
    }
    lock?.close();
    assert.deepEqual(
      [readFileSync(f.plist("server"), "utf8"), ...f.calls()],
      before,
    );
    assert.equal(existsSync(join(f.live, "settings.json")), false);
  });

  test("A removal keeps the data, and a setup brings Ducky back", async (t) => {
    const f = await newcomer(t);
    const one = f.publish("one", { broken: picky });
    const db = join(f.home, "own.sqlite");
    assert.ok((await f.setup([], { DUCKY_DB: db })).ok);
    note(db, "kept");
    f.tunnel();
    // It also starts the access from other devices again, with a file that it did not write.
    const tunnel = readFileSync(f.plist("tunnel"), "utf8");
    assert.ok((await f.setup()).ok);
    assert.equal(readFileSync(f.plist("tunnel"), "utf8"), tunnel);
    assert.deepEqual(f.loaded().sort(), labels);
    const removed = await f.setup(["remove"]);
    assert.ok(removed.ok, removed.text);
    assert.ok(removed.text.includes(f.live) && removed.text.includes(db));
    await isGone(f);
    assert.equal(f.terminal(), undefined);
    for (const name of ["dashboard", "server", "tunnel"] as const)
      assert.equal(existsSync(f.plist(name)), false);
    assert.deepEqual([f.current(), note(db)], [one, ["kept"]]);
    const again = await f.setup(["remove"]);
    assert.ok(again.ok);
    assert.match(again.text, /^Nothing is installed\.\n/);

    // This version worked before, so a failure does not forget it.
    const failed = await f.setup([], {
      ...{ DUCKY_ASANA_WORKSPACE: "bad", DUCKY_RELEASE_SECONDS: "4" },
    });
    assert.equal(failed.ok, false);
    await isGone(f);
    assert.equal(existsSync(f.plist("server")), false);
    assert.equal(f.current(), one);
    const back = await f.setup([], { DUCKY_DB: db });
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    assert.deepEqual(note(db), ["kept"]);
  });

  test("A removal stops what has no file and no version", async (t) => {
    const f = await newcomer(t);
    f.publish("one");
    assert.ok((await f.setup()).ok);
    f.tunnel();
    f.control("bootstrap", "gui/0", f.plist("tunnel"));
    assert.deepEqual(f.loaded().sort(), labels);
    for (const file of [
      f.plist("dashboard"),
      f.plist("server"),
      f.plist("tunnel"),
      join(f.live, "current"),
    ])
      rmSync(file);
    // Its modules can be gone too.
    rmSync(join(f.ducky, "node_modules"));
    const removed = await f.setup(["remove"]);
    assert.ok(removed.ok, removed.text);
    await isGone(f);
    assert.match((await f.setup(["remove"])).text, /^Nothing is installed/);
  });

  test("A removal waits for a launch, and then removes nothing", async (t) => {
    const f = await newcomer(t);
    f.publish("one", { sending: 1 });
    assert.ok((await f.setup()).ok);
    const refused = await f.setup(["remove"]);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /nothing was removed/);
    assert.ok(existsSync(f.plist("server")));
    assert.equal(await f.page(), "one");
  });

  test("The owner can choose a launcher with its skill, and go back", async (t) => {
    const f = await newcomer(t);
    f.publish("one");
    const db = join(f.home, "own/ducky.sqlite");
    const settings = join(f.home, "own/settings.json");
    const saved = () => JSON.parse(readFileSync(settings, "utf8"));
    const own = join(f.home, "launcher");
    writeFileSync(own, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(join(f.home, "plain"), "");
    const more = { DUCKY_DB: db };
    // Also before the installation, which then keeps it.
    const early = ["launcher", "asana", "~/launcher", "sample:asana"];
    const first = await f.setup(early, more);
    assert.ok(first.ok, first.text);
    const asana = { launcher: { command: own, skill: "sample:asana" } };
    assert.deepEqual(saved(), { services: { asana } });
    assert.deepEqual(f.calls(), []);
    assert.ok((await f.setup([], more)).ok);
    writeFileSync(
      settings,
      JSON.stringify({
        later: 1,
        services: { asana: { ...asana, workspace: "7" } },
      }),
    );
    for (const [args, expected] of [
      [["github", "public"], /Only asana can have a launcher/],
      [["asana", "~/absent", "sample"], /not a program/],
      [["asana", "~/plain", "sample"], /not a program/],
      [["asana", "launcher", "sample"], /not a program/],
      [["asana", own, "Not a skill"], /not the name of a skill/],
    ] as const) {
      const refused = await f.setup(["launcher", ...args]);
      assert.equal(refused.ok, false);
      assert.match(refused.text, expected);
    }
    assert.deepEqual(f.starts(), ["one"]);
    const back = await f.setup(["launcher", "asana", "public"]);
    assert.ok(back.ok, back.text);
    assert.deepEqual(saved(), {
      later: 1,
      services: { asana: { workspace: "7", launcher: null } },
    });
    assert.deepEqual(f.starts(), ["one", "one"]);
    writeFileSync(settings, "{");
    const unread = await f.setup(["launcher", "asana", "public"]);
    assert.match(unread.text, /cannot read settings\.json/);
    assert.equal(readFileSync(settings, "utf8"), "{");
  });
});
