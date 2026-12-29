import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { gitId, isReady } from "../server/storage/release.ts";
import { openStores } from "../server/storage/index.ts";

import { setup, skip, until, world } from "./release.fixture.ts";

// Each test waits for its own processes, so they can share the time.
describe("release", { concurrency: 8, skip }, () => {
  test("A release with the real npm serves a commit, whatever happens later in the workspace", async (t) => {
    const f = await world(t, { realNpm: true });
    const one = await f.release("one");
    assert.equal(await f.page(), "one");
    f.write("draft");
    assert.equal(await f.page(), "one");
    const refused = await f.run("local");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /Commit/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
  });

  test("A commit that fails its checks never replaces the live one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    assert.deepEqual(f.npm(), ["ci", "run check", "prune"]);
    const two = f.commit("two", {
      check: `for i in $(seq 30); do printf "\\033[31mline $i\\033[0m%0600d\\n" 0; done;
echo "Failed test: a.test.ts · first"; echo "Failed test: b.test.ts · second"; false`,
    });
    const failed = await f.run("local");
    assert.equal(failed.ok, false);
    assert.match(failed.text, /line 1\b/);
    assert.deepEqual(f.npm(), ["ci", "run check"]);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
    assert.deepEqual(f.ready(), []);
    const { message, during } = f.progress()!;
    assert.equal(during, "check");
    assert.equal(
      message,
      `The checks or the build failed for ${two.slice(0, 7)}. Nothing changed.`,
    );

    // The next update keeps the reason.
    f.publish([f.commit("three"), "SUCCESS"]);
    assert.ok((await f.run()).ok);
    const [{ step, output, tests }, ...more] = f.failures();
    assert.deepEqual(more, []);
    assert.equal(step, "check");
    assert.deepEqual(tests, ["a.test.ts · first", "b.test.ts · second"]);
    assert.equal(output.length, 20);
    assert.match(output[0], /^line 110+$/);
    assert.match(output[19], /^line 300+$/);
    assert.equal(output[19].length, 500);
  });

  test("The log and the page have the step that failed", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const steps = [
      ["download", "f".repeat(40), /fatal/],
      ["install", f.commit("two", { lockFile: false }), /^installed$/],
      [
        "check",
        f.commit("three", { build: "echo private; false" }),
        /^private$/,
      ],
    ] as const;
    for (const [step, commit, printed] of steps) {
      // A preparation says it only in the log.
      const before = f.progress();
      assert.equal((await f.run("prepare", commit)).ok, false);
      assert.deepEqual(f.progress(), before);
      assert.deepEqual(f.ready(), []);
      assert.equal((await f.run("update", commit)).ok, false);
      const { message, ...run } = f.progress()!;
      assert.deepEqual([run.step, run.during], ["failed", step]);
      assert.doesNotMatch(message!, /private|fatal/);
      if (step === "check") assert.match(message!, /^The build failed for/);
      const lines = f.failures().slice(-2);
      assert.deepEqual(
        lines.map((line) => [line.command, line.commit, line.step]),
        [
          ["prepare", commit, step],
          ["update", commit, step],
        ],
      );
      for (const { output } of lines) assert.match(output.join("\n"), printed);
    }
    assert.deepEqual(f.kept(), [one]);
  });

  test("An update of a version that is ready only restarts", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.npm();
    const before = f.progress();
    const two = f.commit("two", {
      build: "ps -o nice= -p $$ >nice",
      check: "false",
    });
    assert.ok((await f.run("prepare", two, "2026-01-02T10:00:00Z")).ok);
    assert.deepEqual(f.npm(), ["ci", "run build", "prune"]);
    assert.deepEqual(f.progress(), before);
    assert.deepEqual([f.kept(), f.ready()], [[one], [two]]);
    assert.equal(await f.page(), "one");
    const nice = join(f.app, "../home/.ducky/ready", two, "nice");
    assert.equal(readFileSync(nice, "utf8").trim(), "19");
    // It is not prepared twice.
    assert.ok((await f.run("prepare", two)).ok);

    assert.ok((await f.run("update", two)).ok);
    assert.deepEqual(f.npm(), []);
    assert.equal(await f.page(), "two");
    assert.equal(f.date(two), "2026-01-02T10:00:00Z");
    assert.deepEqual([f.kept(), f.ready()], [[one, two].sort(), []]);
  });

  for (const works of [true, false])
    test(`An update during a preparation that ${works ? "works uses it" : "fails does the steps itself"}`, async (t) => {
      const f = await world(t, { wait: 60 });
      await f.release("one");
      f.npm();
      const two = f.commit("two", { build: f.slow(works ? "true" : f.once) });
      const prepared = f.run("prepare", two);
      await f.building();
      const updated = f.run("update", two);
      await until(() => f.progress()?.step === "start");
      f.finish();
      assert.equal((await prepared).ok, works);
      const { ok, text } = await updated;
      assert.ok(ok, text);
      assert.equal(await f.page(), "two");
      assert.equal(
        f.npm().filter((call) => call === "ci").length,
        works ? 1 : 2,
      );
    });

  test("A preparation that is killed leaves nothing to install", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two", { build: f.slow() });
    const prepared = f.run("prepare", two);
    await f.building();
    f.kill();
    assert.equal((await prepared).ok, false);
    const [draft, ...more] = f.ready();
    assert.deepEqual(more, []);
    assert.match(draft, /^\.new-/);
    assert.equal(isReady(join(f.app, "../home/.ducky"), two), false);
    // A newer version removes it, and then the older one that was ready.
    for (const version of ["three", "four"]) {
      const commit = f.commit(version);
      assert.ok((await f.run("prepare", commit)).ok);
      assert.deepEqual(f.ready(), [commit]);
    }
    assert.deepEqual(f.kept(), [one]);
  });

  test("A preparation that never ends stops itself, without the server", async (t) => {
    const f = await world(t, { limit: 4 });
    await f.release("one");
    const slow = f.commit("slow", { build: f.slow() });
    const prepared = f.run("prepare", slow);
    await f.building();
    assert.equal((await prepared).ok, false);
    await f.stopped();
    f.silence();
    assert.equal((await f.run("prepare", f.commit("two"))).ok, false);
    const lock = f.lockBuild();
    assert.ok(lock);
    lock.close();
    assert.equal(f.failures().at(-1).step, "download");
  });

  test("A rollback or a release of a kept version keeps the one that is prepared", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = await f.release("two");
    const three = f.commit("three", { build: f.slow() });
    const prepared = f.run("prepare", three);
    await f.building();
    const back = await f.run("rollback");
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    f.finish();
    assert.ok((await prepared).ok);
    assert.ok((await f.run("update", two)).ok);
    assert.equal(await f.page(), "two");
    assert.deepEqual(f.ready(), [three]);
  });

  test("A preparation does nothing while a release or a build runs", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.npm();
    const two = f.commit("two");
    for (const take of [f.lock, f.lockBuild]) {
      const lock = take();
      const { ok, text } = await f.run("prepare", two);
      assert.ok(ok, text);
      lock?.close();
    }
    const building = f.lockBuild();
    const refused = await f.run("update", two);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /still being prepared/);
    assert.equal(f.progress()?.during, "start");
    building?.close();
    assert.deepEqual(f.npm(), []);
    // Nothing of the preparation is a failure.
    assert.deepEqual(
      f.failures().map((line) => line.command),
      ["update"],
    );
  });

  test("A release that does not answer gives way to the last one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = await f.release("two");
    f.commit("three", { snapshot: 502 });
    const failed = await f.run("local");
    assert.equal(failed.ok, false);
    assert.match(failed.text, new RegExp(two.slice(0, 7) + " is live again"));
    assert.equal(await f.page(), "two");
    assert.equal((await f.run("rollback")).ok, true);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
  });

  test("A slow version has the whole wait, and one whose process stopped does not", async (t) => {
    const f = await world(t);
    await f.release("one");
    // More than a quarter of the wait.
    const slow = await f.release("slow", { delay: 1300 });
    assert.equal(await f.page(), "slow");
    appendFileSync(f.serverLog, "from another start\n");
    const silent = f.commit("silent", { snapshot: 502 });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(f.progress()?.wentBack, true);
    const broken = f.commit("broken", { broken: true, delay: 300 });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(f.linked("current"), slow);
    const { step, during } = f.progress()!;
    assert.deepEqual([step, during], ["failed", "restart"]);

    // The log keeps both.
    assert.equal(statSync(f.log).mode & 0o777, 0o600);
    const [first, second, ...more] = f.failures();
    assert.deepEqual(more, []);
    assert.deepEqual(
      [first, second].map((line) => [line.command, line.commit, line.step]),
      [
        ["local", silent, "restart"],
        ["local", broken, "restart"],
      ],
    );
    // With what the service said since that start.
    assert.doesNotMatch(first.output.join(), /another start|broken/);
    assert.match(second.output.join("\n"), /^Error: broken$/m);
    assert.ok(second.output.length <= 20);
    for (const { at, message } of [first, second]) {
      assert.ok(Date.now() - Date.parse(at) < 60_000);
      assert.match(message, /is live again.*update\.log.*server\.log/);
    }
    assert.match(first.request, /^GET \/api\/snapshot answered 502/);
    assert.ok(first.waited >= 2, String(first.waited));
    assert.match(second.request, /^GET \/ failed .*ECONNREFUSED/);
    assert.ok(second.waited < 2, String(second.waited));

    // The previous version can fail too. The log tells both.
    const server = join(f.app, "../home/.ducky/current/server.mjs");
    writeFileSync(server, "throw Error('broken')");
    f.commit("last", { snapshot: 503 });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(f.progress()?.wentBack, undefined);
    const last = f.failures()[2];
    assert.doesNotMatch(last.output.join(), /broken/);
    assert.match(last.request, /answered 503/);
    assert.match(last.message, /answered 503.*ECONNREFUSED/);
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
    assert.ok((await f.run("local")).ok);
    assert.equal(f.linked("previous"), one);
    assert.equal(await f.page(), "two");
  });

  test("A service that starts elsewhere is left alone", async (t) => {
    const f = await world(t);
    f.commit("one");
    f.plist(f.app);
    const refused = await f.run("local");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /npm run setup/);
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
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    const two = f.commit("two", { format: 2, snapshot: 502 });
    const failed = await f.run("local");
    assert.equal(failed.ok, false);
    assert.match(failed.text, /is live again.*uses the database copy/);
    // No time is lost on a database that the older release cannot read.
    assert.deepEqual(f.starts(), [one, two, one]);
    assert.equal(await f.page(), "one");
    assert.deepEqual(
      { ...f.sql("PRAGMA user_version")[0] },
      { user_version: 1 },
    );
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A live release that fails when it is installed again does not bring an old copy back", async (t) => {
    const f = await world(t);
    // It can read format 2, but left its copy in format 1.
    await f.release("one", { format: 2 });
    f.sql("PRAGMA user_version = 1");
    const two = await f.release("two", { format: 2 });
    f.sql("INSERT INTO note VALUES ('new')");
    const server = join(f.app, "../home/.ducky/current/server.mjs");
    writeFileSync(server, "throw Error('broken')");
    assert.equal(f.linked("current"), two);
    assert.equal((await f.run("local")).ok, false);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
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
    const id = crypto.randomUUID();
    const { plans, close } = openStores(f.dbPath);
    plans.add({
      ...{
        id,
        title: "Sample",
        awaited: "",
        createdAt: "2026-01-01T00:00:00Z",
      },
      ...{ condition: { type: "pr", number: 1 }, state: { kind: "waiting" } },
      request: {
        ...{ requestId: id, orchestrator: "paseo", projectId: id },
        ...{ profile: "auto", provider: "codex", instructions: "" },
        prompt: "Sample",
      },
    });
    close();
    // The app of this test reads only its own format.
    f.sql("PRAGMA user_version = 1");
    // The release cannot read this copy, so nothing may change.
    const refused = await f.run("restore", `release-${two}.sqlite`);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /as it was/);
    const after = openStores(f.dbPath);
    assert.deepEqual(
      after.plans.list().map((p) => p.state.kind),
      ["waiting"],
    );
    assert.equal(after.plans.paused(), false);
    after.close();
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
  });

  test("The latest commit that passed its CI goes live, not the local one", async (t) => {
    const f = await world(t);
    await f.release("one");
    // CI ran its checks.
    const two = f.commit("two", { check: "false" });
    const three = f.commit("three");
    f.commit("local");
    f.npm();
    f.write("draft");
    f.publish([three, "PENDING"], [two, "SUCCESS"]);
    const done = await f.run();
    assert.ok(done.ok, done.text);
    assert.match(done.text, /its CI is running/);
    assert.deepEqual(f.npm(), ["ci", "run build", "prune"]);
    assert.equal(await f.page(), "two");
    assert.equal(f.linked("current"), two);
    assert.equal(f.date(two), "2026-01-02T10:00:00Z");
    assert.equal(f.progress()?.step, "done");
    assert.match(f.git("status", "--porcelain"), /page.html/);
    assert.equal(f.git("show", "HEAD:page.html"), "local");
  });

  test("Without a passed CI or an answer from GitHub, nothing changes", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two");
    f.publish([two, "FAILURE"], [one, null]);
    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(refused.text, /No recent commit of main passed/);
    writeFileSync(join(f.app, "../main.json"), "{}");
    const silent = await f.run();
    assert.equal(silent.ok, false);
    assert.match(silent.text, /GitHub does not answer/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
  });

  test("A change of the macOS services waits for the setup", async (t) => {
    const f = await world(t);
    const one = await f.release("one", { services: "old" });
    const services = readFileSync(setup, "utf8");
    const two = f.commit("two", { services });
    f.publish([two, "SUCCESS"], [one, "SUCCESS"]);
    for (let i = 0; i < 2; i++) {
      const refused = await f.run();
      assert.equal(refused.ok, false);
      assert.match(refused.text, /npm run setup\nnpm run release/);
      assert.equal(await f.page(), "one");
      assert.deepEqual(f.kept(), [one]);
    }
    const prepared = await f.setup();
    assert.ok(prepared.ok, prepared.text);
    const done = await f.run();
    assert.ok(done.ok, done.text);
    assert.doesNotMatch(done.text, /macOS services/);
    assert.equal(await f.page(), "two");
    const back = await f.run("rollback");
    assert.ok(back.ok, back.text);
    assert.match(back.text, /another version of the macOS services/);
    assert.equal(await f.page(), "one");
  });

  test("A change of the gateway is announced and installed", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two", { gateway: "new" });
    f.publish([two, "SUCCESS"], [one, "SUCCESS"]);
    const done = await f.run();
    assert.ok(done.ok, done.text);
    assert.match(
      done.text,
      /git pull && npm ci\nnpm run remote:setup -- gateway/,
    );
    assert.equal(await f.page(), "two");
    assert.doesNotMatch((await f.run()).text, /gateway/);
  });

  test("A finished job does not run again when the Mac restarts", async (t) => {
    const f = await world(t);
    await f.release("one");
    const job = join(
      f.app,
      "../home/Library/LaunchAgents/local.ducky.update.plist",
    );
    const two = f.commit("two");
    writeFileSync(job, "");
    assert.ok((await f.run("update", two)).ok);
    assert.equal(existsSync(job), false);
    writeFileSync(job, "");
    assert.equal((await f.run("update", "f".repeat(40))).ok, false);
    assert.equal(existsSync(job), false);
  });

  test("Two releases never run together", async (t) => {
    const f = await world(t);
    await f.release("one");
    const lock = f.lock();
    f.commit("two");
    const refused = await f.run("local");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /Another release is running/);
    assert.equal(f.progress()?.step, "done");
    lock?.close();
    assert.ok((await f.run("local")).ok);
    assert.equal(await f.page(), "two");
  });

  test("The restart gives up when a launch does not finish", async (t) => {
    const f = await world(t);
    const one = await f.release("one", { sending: 1 });
    const two = f.commit("two");
    const waiting = f.run("local");
    await until(() => f.progress()?.step === "restart");
    // Nothing else can build now, and so remove the version before it is live.
    assert.equal(f.lockBuild(), undefined);
    const refused = await waiting;
    assert.equal(refused.ok, false);
    assert.match(refused.text, /did not finish/);
    assert.deepEqual(f.ready(), [two]);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
    assert.equal(f.progress()?.step, "failed");
  });

  test("An interrupted update or rollback can run again", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two");
    assert.ok((await f.run("update", two, "2026-01-02T10:00:00Z")).ok);
    assert.ok((await f.run("update", two)).ok);
    assert.equal(await f.page(), "two");
    assert.equal(f.linked("previous"), one);
    assert.ok((await f.run("rollback", one)).ok);
    assert.ok((await f.run("rollback", one)).ok);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("previous"), two);
  });

  test("A rollback that fails for another reason keeps the database", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    await f.release("two");
    f.sql("UPDATE note SET value = 'new'");
    const server = join(f.app, "../home/.ducky/previous/server.mjs");
    writeFileSync(server, "throw Error('broken')");
    const failed = await f.run("rollback");
    assert.equal(failed.ok, false);
    assert.equal(f.progress()?.step, "failed");
    assert.equal(f.progress()?.wentBack, undefined);
    assert.equal(await f.page(), "two");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
  });

  test("An interrupted rollback still finds the older copy of the database", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    const two = await f.release("two", { format: 2 });
    f.sql("UPDATE note SET value = 'new'");
    // The Mac stopped after the older release became "current".
    f.link("previous", two);
    f.link("current", one);
    const done = await f.run("rollback", one);
    assert.ok(done.ok, done.text);
    assert.match(f.progress()!.message!, /uses the database copy/);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
  });

  test("A failed update that the Mac interrupted keeps the readable copy", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    // Only a kept release can be tried again without a new build.
    const two = await f.release("two", { format: 2 });
    const page = join(f.app, "../home/.ducky/current/server.mjs");
    writeFileSync(page, "throw Error('broken')");
    f.link("previous", two);
    // The older release was coming back, but the database has the new format.
    f.link("current", one);
    f.report(two, "restart");
    assert.equal((await f.run("update", two)).ok, false);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("Ctrl-C during the restart does not leave a broken version", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    // Some services have no log.
    f.plist(join(f.app, "../home/.ducky/current"), "");
    const two = f.commit("two", { snapshot: 502 });
    const done = f.run("local");
    await until(() => f.linked("current") === two);
    f.interrupt();
    assert.match((await done).text, /does not answer.*is live again/);
    assert.equal(f.linked("current"), one);
    assert.equal(await f.page(), "one");
  });

  test("An update never starts on an old copy of the database", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = await f.release("two", { format: 2 });
    assert.ok((await f.run("rollback")).ok);
    f.sql("INSERT INTO note VALUES ('later')");
    const server = join(f.app, "../home/.ducky/previous/server.mjs");
    // It fails on the current database only, so the old copy would hide the loss.
    writeFileSync(
      server,
      readFileSync(server, "utf8").replace(
        "createServer((",
        'if (db.prepare("SELECT * FROM note").all().length) throw Error("broken");createServer((',
      ),
    );
    assert.equal((await f.run("update", two)).ok, false);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "later");
  });

  for (const more of ["", "remote access"])
    test(`An update, a return and a restore keep the service${more && " with its " + more}`, async (t) => {
      const f = await world(t);
      const row = (name: string, value: string) =>
        `<key>${name}</key><string>${value}</string>`;
      if (more)
        f.plist(
          join(f.app, "../home/.ducky/current"),
          f.serverLog,
          row("DUCKY_PUBLIC_ORIGIN", "https://ducky.example.com") +
            row("DUCKY_REMOTE_PORT", "4180"),
        );
      const services = readFileSync(setup, "utf8");
      const one = await f.release("one", { services });
      const before = readFileSync(f.service, "utf8");
      const two = f.commit("two", { services });
      f.publish([two, "SUCCESS"], [one, "SUCCESS"]);
      // The same services need no command.
      const updated = await f.run();
      assert.ok(updated.ok, updated.text);
      assert.doesNotMatch(updated.text, /npm run/);
      assert.equal(await f.page(), "two");
      assert.ok((await f.run("rollback")).ok);
      assert.equal(await f.page(), "one");
      const restored = await f.run("restore", `release-${two}.sqlite`);
      assert.ok(restored.ok, restored.text);
      assert.equal(await f.page(), "one");
      assert.equal(readFileSync(f.service, "utf8"), before);
    });

  test("A restart keeps the version, and needs one", async (t) => {
    const f = await world(t);
    const none = await f.run("restart");
    assert.equal(none.ok, false);
    assert.match(none.text, /No version is installed/);
    const one = await f.release("one");
    f.commit("two");
    const done = await f.run("restart");
    assert.ok(done.ok, done.text);
    assert.deepEqual(f.starts(), [one, one]);
    assert.equal(f.progress()?.step, "done");
    assert.doesNotMatch((await f.run("unknown")).text, /restart|stop/);
  });

  test("A stop waits for a launch, and works on what a broken installation left", async (t) => {
    const f = await world(t);
    const one = await f.release("one", { sending: 1 });
    const refused = await f.run("stop");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /did not finish/);
    assert.equal(await f.page(), "one");

    // Without its file, the port of the environment says where to ask.
    rmSync(f.service);
    assert.equal((await f.run("stop")).ok, false);
    assert.ok(f.isRunning());
    rmSync(join(f.app, "../home/.ducky/current"));
    const progress = f.progress();
    const done = await f.run("stop");
    assert.ok(done.ok, done.text);
    assert.match(done.text, /Ducky is stopped/);
    assert.doesNotMatch(done.text, /is live/);
    assert.equal(f.isRunning(), false);
    assert.deepEqual(f.progress(), progress);
    assert.ok((await f.run("stop")).ok);
    assert.deepEqual(f.kept(), [one]);
  });

  test("Listing the copies is not reported as a failed release", async (t) => {
    const f = await world(t);
    await f.release("one");
    assert.match((await f.run("restore")).text, /Copies:/);
    assert.equal(f.progress()?.step, "done");
  });
});

test("A file or a folder has the ID that Git gives it", () => {
  const cwd = folder("git");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  for (const path of ["a/b", "a.d"])
    mkdirSync(join(cwd, "deploy", path), { recursive: true });
  for (const path of ["a/b/c", "a.d/e", "a-b", "z"])
    writeFileSync(join(cwd, "deploy", path), path);
  execFileSync("chmod", ["+x", join(cwd, "deploy/z")]);
  git("add", "-A");
  const tree = git("write-tree");
  assert.equal(gitId(join(cwd, "deploy")), git("rev-parse", tree + ":deploy"));
  assert.equal(
    gitId(join(cwd, "deploy/a-b")),
    git("rev-parse", tree + ":deploy/a-b"),
  );
});
