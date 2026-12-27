import "../testing/setup.ts";
import { world, type World } from "./workflows.fixture.ts";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { type NotificationChoices } from "../shared/schema/notifications.ts";
import { backUp, restore } from "./storage/backups.ts";
import { openDevices } from "./storage/devices.ts";
import { lockReleases, writeProgress } from "./storage/release.ts";
import { openUpdates } from "./updates.ts";

const live = "a".repeat(40);
const wanted = "b".repeat(40);

// A live release that can be updated, and a paired device for each choice.
async function updated(w: World, ...choices: NotificationChoices[]) {
  const folder = join(dirname(w.dbPath), "live");
  const app = join(folder, "releases", live);
  mkdirSync(join(app, "deploy/gateway"), { recursive: true });
  writeFileSync(join(app, "deploy/mac-services.mjs"), "services");
  symlinkSync(join("releases", live), join(folder, "current"));
  const { dbPath } = w;
  w.services.updates = openUpdates({
    ...{ folder, app, dbPath, readMain: async () => [] },
  });
  await w.restart(() => {
    const devices = openDevices(dbPath);
    for (const [i, choice] of choices.entries())
      devices.subscribe(
        "device" + i,
        {
          endpoint: "https://fcm.googleapis.com/" + i,
          keys: { p256dh: "", auth: "" },
        },
        choice,
      );
    devices.close();
    backUp(dbPath, "copy.sqlite");
  });
  return {
    folder,
    // The release script tries a version and goes back, without the replaced database.
    async fail(during = async () => {}) {
      const lock = lockReleases(folder);
      writeProgress(folder, wanted, "restart");
      await w.restart(() => {
        rmSync(dbPath);
        restore(dbPath, "copy.sqlite");
      });
      await during();
      writeProgress(folder, wanted, "failed", "It does not answer.", true);
      lock!.close();
    },
  };
}

const all = { agents: true, prs: true, titles: false };
const none = { agents: false, prs: false, titles: false };

test("A failed update is told once to each device, with the tasks that need the owner", async (t) => {
  const w = await world(t, { openPR: true });
  await w.launch();
  await w.observe();
  const f = await updated(w, all, none);
  w.state.pushed.length = 0;
  await f.fail(async () => {
    await w.observe();
    await w.observe();
    assert.deepEqual(w.state.pushed, []);
    assert.deepEqual(await w.news(), []);
  });
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  const [message, other, ...more] = w.state.pushed;
  assert.deepEqual(more, []);
  assert.deepEqual(message, other);
  assert.match(message.title, /update.*failed/);
  assert.equal(
    message.body,
    "The previous version is live again. 1 task needs you.",
  );
  assert.equal(message.path, "/#overview");
  await w.observe();
  await w.restart();
  await w.observe();
  assert.equal(w.state.pushed.length, 2);

  // A rollback that failed is not news, because the owner asked for it.
  writeProgress(f.folder, live, "failed", "It does not answer.");
  await w.observe();
  assert.equal(w.state.pushed.length, 2);
});

test("A failed update says that the starts are paused, and adds the other news that a device wants", async (t) => {
  const w = await world(t, { review: undefined, fix: undefined });
  const request = await w.launch();
  await w.observe();
  const f = await updated(w, all, none);
  w.state.pushed.length = 0;
  await f.fail();
  w.end(w.agent(request.requestId));
  w.pass(5);
  await w.observe();
  const paused =
    "The previous version is live again. Planned starts are paused.";
  assert.deepEqual(w.state.pushed.map((m) => m.body).sort(), [
    paused,
    paused + " Also: Agent finished.",
  ]);

  // A second failure is news again. Nothing was left to the owner this time.
  await w.post("plans", { type: "pause", paused: false });
  w.pass(1);
  writeProgress(f.folder, wanted, "failed", "It does not answer.", true);
  await w.observe();
  assert.deepEqual(
    w.state.pushed.slice(2).map((m) => m.body),
    Array(2).fill("The previous version is live again."),
  );
});
