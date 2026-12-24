import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("release.mjs", import.meta.url));

// A small app, a home folder and a launchctl that starts the app from them.
async function world(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ducky-release-")));
  const home = join(root, "home");
  const app = join(root, "app");
  const bin = join(root, "bin");
  const agents = join(home, "Library", "LaunchAgents");
  for (const path of [app, bin, agents]) mkdirSync(path, { recursive: true });
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  const live = join(home, ".ducky");
  const plist = (folder: string) =>
    writeFileSync(
      join(agents, "local.ducky.server.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>WorkingDirectory</key><string>${folder}</string>
<key>EnvironmentVariables</key><dict><key>DUCKY_PORT</key><string>${port}</string></dict>
</dict></plist>`,
    );
  plist(join(live, "current"));
  const pid = join(root, "pid");
  writeFileSync(
    join(bin, "launchctl"),
    `#!/bin/sh
case $1 in
  print) [ -f ${pid} ] ;;
  bootout) [ -f ${pid} ] && kill $(cat ${pid}); rm -f ${pid} ;;
  bootstrap) cd ${live}/current && { node server.mjs ${port} >/dev/null 2>&1 & echo $! >${pid}; } ;;
esac
`,
  );
  chmodSync(join(bin, "launchctl"), 0o755);
  t.after(() => {
    spawnSync(join(bin, "launchctl"), ["bootout"]);
    rmSync(root, { recursive: true });
  });
  const env = {
    ...process.env,
    HOME: home,
    PATH: bin + ":" + process.env.PATH,
    DUCKY_RELEASE_SECONDS: "3",
  };
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      { cwd: app, encoding: "utf8", stdio: "pipe" },
    ).trim();
  git("init", "-q");
  const write = (version: string, { check = "true", snapshot = 200 } = {}) => {
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        name: "app",
        version: "1.0.0",
        scripts: {
          check: `${check} && mkdir -p dist && cp page.html dist/index.html`,
        },
      }),
    );
    writeFileSync(
      join(app, "package-lock.json"),
      JSON.stringify({
        name: "app",
        version: "1.0.0",
        lockfileVersion: 3,
        packages: { "": { name: "app", version: "1.0.0" } },
      }),
    );
    writeFileSync(join(app, "page.html"), version);
    writeFileSync(
      join(app, "server.mjs"),
      `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
createServer((req, res) => {
  if (req.url === "/api/snapshot") res.statusCode = ${snapshot};
  res.end(readFileSync("dist/index.html"));
}).listen(process.argv[2], "127.0.0.1");`,
    );
  };
  const commit = (...args: Parameters<typeof write>) => {
    write(...args);
    git("add", "-A");
    git("commit", "-q", "-m", args[0]);
    return git("rev-parse", "HEAD");
  };
  const run = (...args: string[]) => {
    const done = spawnSync(process.execPath, [script, ...args], {
      cwd: app,
      env,
      encoding: "utf8",
    });
    return { ok: done.status === 0, text: done.stdout + done.stderr };
  };
  const release = (...args: Parameters<typeof write>) => {
    const id = commit(...args);
    const done = run();
    assert.ok(done.ok, done.text);
    return id;
  };
  return {
    app,
    write,
    commit,
    run,
    release,
    plist,
    page: async () => (await fetch(`http://127.0.0.1:${port}/`)).text(),
    linked: (name: string) =>
      existsSync(join(live, name)) && basename(readlinkSync(join(live, name))),
    kept: () => readdirSync(join(live, "releases")).sort(),
  };
}

test("A release serves a commit, whatever happens later in the workspace", async (t) => {
  const f = await world(t);
  const one = f.release("one");
  assert.equal(await f.page(), "one");
  f.write("draft");
  assert.equal(await f.page(), "one");
  const refused = f.run();
  assert.equal(refused.ok, false);
  assert.match(refused.text, /Commit/);
  assert.equal(await f.page(), "one");
  assert.deepEqual(f.kept(), [one]);
});

test("A commit that fails its checks never replaces the live one", async (t) => {
  const f = await world(t);
  const one = f.release("one");
  f.commit("two", { check: "false" });
  assert.equal(f.run().ok, false);
  assert.equal(await f.page(), "one");
  assert.deepEqual(f.kept(), [one]);
});

test("A release that does not answer gives way to the last one", async (t) => {
  const f = await world(t);
  const one = f.release("one");
  const two = f.release("two");
  f.commit("three", { snapshot: 502 });
  const failed = f.run();
  assert.equal(failed.ok, false);
  assert.match(failed.text, new RegExp(two.slice(0, 7) + " is live again"));
  assert.equal(await f.page(), "two");
  assert.equal(f.run("rollback").ok, true);
  assert.equal(await f.page(), "one");
  assert.equal(f.linked("current"), one);
});

test("A rollback returns to the previous release, and back", async (t) => {
  const f = await world(t);
  f.release("one");
  assert.equal(f.run("rollback").ok, false);
  assert.equal(await f.page(), "one");
  const two = f.release("two");
  const three = f.release("three");
  assert.deepEqual(f.kept(), [two, three].sort());
  assert.ok(f.run("rollback").ok);
  assert.equal(await f.page(), "two");
  assert.ok(f.run("rollback").ok);
  assert.equal(await f.page(), "three");
});

test("Releasing the live commit again keeps the previous one", async (t) => {
  const f = await world(t);
  const one = f.release("one");
  f.release("two");
  assert.ok(f.run().ok);
  assert.equal(f.linked("previous"), one);
  assert.equal(await f.page(), "two");
});

test("A service that starts elsewhere is left alone", async (t) => {
  const f = await world(t);
  f.commit("one");
  f.plist(f.app);
  const refused = f.run();
  assert.equal(refused.ok, false);
  assert.match(refused.text, /remote:setup/);
  assert.equal(f.linked("current"), false);
});
