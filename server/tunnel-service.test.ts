import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { folder } from "../testing/folder.ts";
import {
  lockReleases,
  readProgress,
  writeProgress,
} from "./storage/release.ts";
import { openTunnel } from "./tunnel-service.ts";

const [current, previous] = ["1", "2"].map((digit) => digit.repeat(40));
const env = { DUCKY_DB: "/data/a.sqlite" };

// A live version with the one before, and a tunnel for which `sentence` is said.
function world(t: TestContext, sentence?: string) {
  const live = folder("live");
  for (const [name, commit] of Object.entries({ current, previous })) {
    mkdirSync(join(live, "releases", commit), { recursive: true });
    symlinkSync(join("releases", commit), join(live, name));
  }
  const asked: unknown[] = [];
  const notes: string[] = [];
  return {
    ...{ asked, live, notes },
    open(isInstalled = true) {
      const { close } = openTunnel({
        ...{ env, every: 5, folder: live, isInstalled },
        async follow(given) {
          asked.push(given);
          return sentence;
        },
        note: (line) => notes.push(line),
      });
      t.after(close);
    },
    message: () => readProgress(live)?.message,
  };
}

async function until(done: () => boolean) {
  for (const end = Date.now() + 5000; !done(); await sleep(5))
    assert.ok(Date.now() < end, "Never true: " + done);
}

test("The tunnel follows once the script of the update is done", async (t) => {
  const { asked, live, message, notes, open } = world(t);
  writeProgress(live, current, "restart");
  const lock = lockReleases(live)!;
  open();
  await sleep(40);
  writeProgress(live, current, "done", { message: "Before." });
  await sleep(40);
  assert.deepEqual(asked, []);
  lock.close();
  await until(() => asked.length > 0);
  await sleep(40);
  const at = (commit: string) => join(live, "releases", commit);
  const given = { version: at(current), before: at(previous), env };
  assert.deepEqual(asked, [given]);
  assert.deepEqual([message(), notes], ["Before.", []]);
});

test("What the owner has to do is added once to what the update said", async (t) => {
  const { asked, live, message, notes, open } = world(t, "Change it.");
  writeProgress(live, current, "done", { message: "Before." });
  open();
  await until(() => message() === "Before. Change it.");
  // The next start.
  open();
  await until(() => asked.length === 2);
  await sleep(40);
  assert.equal(message(), "Before. Change it.");
  assert.equal(notes[0], "Change it.");
});

test("A workspace never changes the tunnel", async (t) => {
  const { asked, live, open } = world(t);
  writeProgress(live, current, "done");
  open(false);
  await sleep(40);
  assert.deepEqual(asked, []);
});
