import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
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
import { DatabaseSync } from "node:sqlite";
import { describe, test, type TestContext } from "node:test";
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
  const write = (
    version: string,
    { check = "true", snapshot = 200, format = 1 } = {},
  ) => {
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
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.env.HOME + "/.ducky/projects.sqlite");
const { user_version } = db.prepare("PRAGMA user_version").get();
if (user_version > ${format}) throw Error("This database is newer.");
db.exec("PRAGMA user_version = ${format}; CREATE TABLE IF NOT EXISTS note (value TEXT)");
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
  const run = async (...args: string[]) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: app, env });
    let text = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (part) => (text += part));
    const [status] = await once(child, "close");
    return { ok: status === 0, text };
  };
  const release = async (...args: Parameters<typeof write>) => {
    const id = commit(...args);
    const done = await run();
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
    copies: () => readdirSync(join(live, "backups")).sort(),
    sql: (text: string) => {
      const db = new DatabaseSync(join(live, "projects.sqlite"));
      try {
        return db.prepare(text).all();
      } finally {
        db.close();
      }
    },
  };
}

const skip = process.platform !== "darwin" && "plutil exists only on macOS";
// Each test waits for its own processes, so they can share the time.
describe("release", { concurrency: 4, skip }, () => {
  test("A release serves a commit, whatever happens later in the workspace", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    assert.equal(await f.page(), "one");
    f.write("draft");
    assert.equal(await f.page(), "one");
    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(refused.text, /Commit/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
  });

  test("A commit that fails its checks never replaces the live one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.commit("two", { check: "false" });
    assert.equal((await f.run()).ok, false);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
  });

  test("A release that does not answer gives way to the last one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = await f.release("two");
    f.commit("three", { snapshot: 502 });
    const failed = await f.run();
    assert.equal(failed.ok, false);
    assert.match(failed.text, new RegExp(two.slice(0, 7) + " is live again"));
    assert.equal(await f.page(), "two");
    assert.equal((await f.run("rollback")).ok, true);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
  });

  test("A rollback returns to the previous release, and back", async (t) => {
    const f = await world(t);
    await f.release("one");
    assert.equal((await f.run("rollback")).ok, false);
    assert.equal(await f.page(), "one");
    const two = await f.release("two");
    const three = await f.release("three");
    assert.deepEqual(f.kept(), [two, three].sort());
    assert.ok((await f.run("rollback")).ok);
    assert.equal(await f.page(), "two");
    assert.ok((await f.run("rollback")).ok);
    assert.equal(await f.page(), "three");
  });

  test("Releasing the live commit again keeps the previous one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    await f.release("two");
    assert.ok((await f.run()).ok);
    assert.equal(f.linked("previous"), one);
    assert.equal(await f.page(), "two");
  });

  test("A service that starts elsewhere is left alone", async (t) => {
    const f = await world(t);
    f.commit("one");
    f.plist(f.app);
    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(refused.text, /remote:setup/);
    assert.equal(f.linked("current"), false);
  });

  test("Each kept release has the database as it left it", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = await f.release("two");
    const three = await f.release("three");
    assert.deepEqual(f.copies(), [`release-${two}.sqlite`]);
    assert.ok((await f.run("rollback")).ok);
    assert.deepEqual(
      f.copies(),
      [two, three].map((id) => `release-${id}.sqlite`).sort(),
    );
  });

  test("A release that upgrades the database and fails gives both back", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    f.commit("two", { format: 2, snapshot: 502 });
    const failed = await f.run();
    assert.equal(failed.ok, false);
    assert.match(failed.text, /is live again/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(
      { ...f.sql("PRAGMA user_version")[0] },
      { user_version: 1 },
    );
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A copy can be restored while the release stays", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    await f.release("two");
    f.sql("UPDATE note SET value = 'new'");
    const unknown = await f.run("restore", "../projects.sqlite");
    assert.equal(unknown.ok, false);
    assert.match(unknown.text, new RegExp(`release-${one}.sqlite`));
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
    const done = await f.run("restore", `release-${one}.sqlite`);
    assert.ok(done.ok, done.text);
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
    assert.equal(await f.page(), "two");
  });

  test("A rollback past a database upgrade uses the older copy", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    const two = await f.release("two", { format: 2 });
    f.sql("UPDATE note SET value = 'new'");
    const done = await f.run("rollback");
    assert.ok(done.ok, done.text);
    assert.match(done.text, /uses the database copy/);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
    // The release cannot read this copy, so nothing may change.
    const refused = await f.run("restore", `release-${two}.sqlite`);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /as it was/);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
  });
});
