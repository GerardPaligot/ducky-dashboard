import "../testing/setup.ts";
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lockReleases, writeProgress } from "./storage/release.ts";
import { openUpdates } from "./updates.ts";

import { ask, id, live, older, own, world } from "./updates.fixture.ts";

const fork = "sample/ducky";
const follow = (repository: string | null) =>
  ["/api/update/repository", { repository }] as const;

test("Every answer says where the updates come from", async (t) => {
  const f = await world(t);
  f.publish({ oid: live, state: "SUCCESS" });
  // A version from before `release.json` had it.
  const first = await f.status();
  assert.deepEqual([first.repository, first.other], [own, undefined]);
  f.silence();
  const g = await world(t);
  g.silence();
  const failed = await g.status();
  assert.ok(failed.problem);
  assert.equal(failed.repository, own);
  const lock = lockReleases(g.folder);
  writeProgress(g.folder, id("4"), "check");
  const { repository, run } = await g.status();
  assert.deepEqual([repository, run?.active], [own, true]);
  lock?.close();
  // Nothing says where a commit of this Mac comes from.
  rmSync(join(g.folder, "releases", live, "package.json"));
  assert.equal((await g.status()).other, undefined);
});

test("A repository with common commits offers only the newer ones", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  assert.equal((await f.status()).preparing, true);
  f.publishIn(
    fork,
    { oid: id("6"), state: "SUCCESS", pr: "New there" },
    { oid: live, state: "SUCCESS", pr: "Already live" },
  );
  assert.equal((await f.post(...follow(fork))).status, 200);
  assert.deepEqual(f.settings.read(), { updates: { repository: fork } });
  assert.deepEqual(f.commits().stopped, [id("4")]);
  // Also for the next start of Ducky.
  for (const { status } of [f, await f.serve()]) {
    const { offer, other, preparing, repository } = await status();
    assert.deepEqual([repository, other], [fork, true]);
    assert.equal(offer?.commit, id("6"));
    assert.deepEqual(
      offer.changes.map((c) => c.title),
      ["New there"],
    );
    // The preparation would already run its code.
    assert.equal(preparing, undefined);
  }
  assert.deepEqual(f.commits().prepared, [id("4")]);
  assert.deepEqual(f.started, []);
  f.publishIn(fork, { oid: live, state: "SUCCESS" });
  await f.post(...follow(fork));
  const same = await f.status();
  assert.deepEqual([same.offer, same.held], [undefined, undefined]);
});

test("A repository without a common commit offers its latest version, whatever its date", async (t) => {
  const f = await world(t);
  writeFileSync(
    join(f.folder, "releases", live, "release.json"),
    '{"date":"2026-06-01T00:00:00Z"}',
  );
  f.publishIn(
    fork,
    { oid: id("7"), state: "PENDING", pr: "Third" },
    { oid: id("6"), state: "SUCCESS", pr: "Second" },
    { oid: id("5"), state: "SUCCESS", pr: "First" },
  );
  await f.post(...follow(fork));
  const { held, offer } = await f.status();
  assert.deepEqual([offer?.commit, offer?.changes], [id("6"), []]);
  assert.deepEqual(held, { commit: id("7"), ci: "pending" });

  // Once it is live, its next versions are ordinary ones.
  f.comesFrom("Sample/Ducky");
  f.publishIn(
    fork,
    { oid: id("6"), state: "SUCCESS", pr: "Second" },
    { oid: live, state: "SUCCESS", pr: "First" },
  );
  await f.post(...follow(fork));
  const next = await f.status();
  assert.deepEqual([next.other, next.preparing], [undefined, true]);
  assert.equal(f.prepared.at(-1)!.at(-1), fork);
  assert.equal(next.offer?.changes.length, 1);
});

test("The first version from another repository needs its name", async (t) => {
  const f = await world(t);
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  await f.post(...follow(fork));
  const update = (repository?: string) =>
    f.post("/api/update", { type: "update", commit: id("6"), repository });
  for (const name of [undefined, own]) {
    const refused = await update(name);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /^Confirm the repository/);
  }
  assert.equal(f.started.length, 0);
  // A return brings nothing from there, so it needs no name.
  const h = await world(t);
  h.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  await h.post(...follow(fork));
  assert.equal((await h.status()).other, true);
  assert.equal((await h.post(...ask("rollback", older))).status, 200);

  assert.equal((await update(fork)).status, 200);
  assert.deepEqual(f.started[0].slice(1), [
    ...["update", id("6"), "2026-01-02T10:00:00Z", fork],
  ]);

  // A page that shows another repository than the one of now.
  const g = await world(t);
  g.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  const wrong = { type: "update", commit: id("4"), repository: fork };
  assert.equal((await g.post("/api/update", wrong)).status, 409);
  const back = { type: "rollback", commit: older };
  assert.equal((await g.post("/api/update", back)).status, 200);
});

test("A repository that Ducky cannot read changes nothing", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  await f.status();
  const refused = await f.post(...follow(fork));
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /^Ducky cannot read sample\/ducky\./);
  assert.equal(existsSync(join(f.folder, "settings.json")), false);
  const { offer, preparing, repository } = await f.status();
  assert.deepEqual([repository, offer?.commit], [own, id("4")]);
  assert.equal(preparing, true);
  assert.deepEqual(f.commits().stopped, []);
  for (const wrong of ["ducky", "../ducky", "sample/..", "a b/c", ""])
    assert.equal((await f.post(...follow(wrong))).status, 400, wrong);
});

test("A repository without a passed CI offers nothing", async (t) => {
  const f = await world(t);
  f.publishIn(fork, { oid: id("6"), state: "FAILURE" }, { oid: id("5") });
  assert.equal((await f.post(...follow(fork))).status, 200);
  const { held, live: shown, offer } = await f.status();
  assert.deepEqual([shown.commit, offer], [live, undefined]);
  assert.deepEqual(held, { commit: id("6"), ci: "failed" });
});

test("The default repository leaves the settings", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  f.settings.change(() => ({ later: true }));
  for (const back of [null, "Example/Ducky"]) {
    await f.post(...follow(fork));
    assert.equal((await f.status()).offer?.commit, id("6"));
    assert.equal((await f.post(...follow(back))).status, 200);
    assert.deepEqual(f.settings.read(), { later: true });
    const { offer, other, repository } = await f.status();
    assert.deepEqual([repository, other], [own, undefined]);
    assert.equal(offer?.commit, id("4"));
  }
});

test("A change in the settings by hand counts at once", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  assert.equal((await f.status()).offer?.commit, id("4"));
  f.settings.change(() => ({ updates: { repository: fork } }));
  const { offer, repository } = await f.status();
  assert.deepEqual([repository, offer?.commit], [fork, id("6")]);
});

test("The repository cannot change during an update", async (t) => {
  const f = await world(t);
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  const lock = lockReleases(f.folder);
  writeProgress(f.folder, id("4"), "check");
  const refused = await f.post(...follow(fork));
  assert.match(refused.body.error, /already running/);
  writeProgress(f.folder, id("4"), "done");
  // One that starts while Ducky reads the other repository.
  f.duringRead(() => writeProgress(f.folder, id("4"), "check"));
  assert.match((await f.post(...follow(fork))).body.error, /already running/);
  lock?.close();
  assert.deepEqual(f.settings.read(), {});
});

test("An answer that still runs prepares nothing from the repository of before", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  const updates = openUpdates(f.options)!;
  const [before] = await Promise.all([updates.status(), updates.follow(fork)]);
  assert.equal(before.repository, own);
  assert.equal((await updates.status()).repository, fork);
  await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(
    f.commits().prepared.length,
    f.commits().stopped.length,
    "A preparation of the old repository goes on",
  );
});

test("Settings that Ducky cannot read stop the updates, and not a return", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  writeFileSync(join(f.folder, "settings.json"), "{");
  const { offer, previous, problem } = await f.status();
  assert.match(problem!, /cannot read settings\.json/);
  assert.deepEqual([offer, previous?.commit], [undefined, older]);
  const refused = await f.post(...follow(null));
  assert.match(refused.body.error, /cannot read settings\.json/);
  assert.equal((await f.post(...ask("rollback", older))).status, 200);
});

test("The commands for the macOS services name a repository that the folder may not have", async (t) => {
  const f = await world(t);
  const changed = {
    ...{ oid: id("6"), state: "SUCCESS", services: id("8") },
    gateway: id("9"),
  };
  f.publish(changed, { oid: live });
  assert.equal(
    (await f.status()).offer!.commands![0],
    "git switch main && git pull && npm ci",
  );
  f.publishIn(fork, changed);
  // Also after its first version.
  for (const from of [own, fork]) {
    f.comesFrom(from);
    await f.post(...follow(fork));
    const { commands, gatewayCommands } = (await f.status()).offer!;
    const [first, , last] = commands!;
    assert.equal(gatewayCommands![0], first);
    assert.match(
      first,
      /^git fetch https:\/\/sample\.test\/sample\/ducky\.git /,
    );
    assert.equal(last, "npm run release -- latest sample/ducky");
  }
});
