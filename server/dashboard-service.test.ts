import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { folder } from "../testing/folder.ts";
import { openDashboard, runDashboard } from "./dashboard-service.ts";
import { lockReleases, writeProgress } from "./storage/release.ts";

const commit = "1".repeat(40);

async function until(done: () => boolean) {
  for (const end = Date.now() + 5000; !done(); await sleep(5))
    assert.ok(Date.now() < end, "Never true: " + done);
}

// A live version, and a system that says what it was asked.
function world(t: TestContext, { isThere = false, fails = false } = {}) {
  const live = folder("live");
  mkdirSync(join(live, "releases", commit), { recursive: true });
  symlinkSync(join("releases", commit), join(live, "current"));
  const did: string[] = [];
  const open = (isInstalled = true) => {
    const { close } = openDashboard({
      ...{ every: 5, folder: live, isInstalled },
      note: () => did.push("note"),
      run() {
        did.push("child");
        return { stop: async () => void did.push("stop") };
      },
      system: {
        isThere: () => isThere,
        async install() {
          did.push("install");
          if (fails) throw Error("private");
        },
        remove: async () => void did.push("remove"),
      },
    });
    t.after(close);
  };
  return { did, live, open };
}

test("After an update of an older script, the child gives its place to the service, once", async (t) => {
  const { did, live, open } = world(t);
  writeProgress(live, commit, "restart");
  const lock = lockReleases(live)!;
  open();
  await sleep(40);
  writeProgress(live, commit, "done");
  // The script still holds the lock, and could go on.
  await sleep(40);
  assert.deepEqual(did, ["child"]);
  lock.close();
  await until(() => did.length === 3);
  await sleep(40);
  assert.deepEqual(did, ["child", "stop", "install"]);
});

test("An update that did not stay installs nothing", async (t) => {
  const { did, live, open } = world(t);
  writeProgress(live, commit, "failed");
  open();
  writeProgress(live, "2".repeat(40), "done");
  await sleep(40);
  assert.deepEqual(did, ["child"]);
});

test("Without its service, the child comes back, with one line in the log", async (t) => {
  const { did, live, open } = world(t, { fails: true });
  writeProgress(live, commit, "done");
  open();
  await until(() => did.length === 6);
  await sleep(40);
  const after = ["stop", "install", "note", "remove", "child"];
  assert.deepEqual(did, ["child", ...after]);
});

test("A service that is there needs no child, and a workspace installs nothing", async (t) => {
  const there = world(t, { isThere: true });
  there.open();
  assert.deepEqual(there.did, []);
  const copy = world(t, { isThere: true });
  writeProgress(copy.live, commit, "done");
  copy.open(false);
  await sleep(40);
  assert.deepEqual(copy.did, ["child"]);
});

test("The child starts again, and gives its port back before its end is told", async (t) => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  await new Promise((done) => probe.close(done));
  const entry = join(folder("entry"), "entry.mjs");
  writeFileSync(
    entry,
    `import { createServer } from "node:http";
createServer((_, res) => res.end(process.env.DUCKY_DASHBOARD_SOCKET)).listen(${port}, "127.0.0.1");
process.on("disconnect", () => process.exit(0));`,
  );
  const child = runDashboard({ entry, note: assert.fail, socket: "/a/b.sock" });
  t.after(child.stop);
  const ask = () =>
    fetch(`http://127.0.0.1:${port}/`).then(
      (r) => r.text(),
      () => "",
    );
  for (let i = 0; i < 200 && !(await ask()); i++) await sleep(20);
  assert.equal(await ask(), "/a/b.sock");
  await child.stop();
  const next = createServer().listen(port, "127.0.0.1");
  t.after(() => next.close());
  await once(next, "listening");
});
