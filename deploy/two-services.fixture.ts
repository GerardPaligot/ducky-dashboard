// Updates around the version that put the page in a service of its own, on any system.
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type TestContext } from "node:test";
import { until } from "./release.fixture.ts";
import { newcomer } from "./setup.fixture.ts";

type Newcomer = Awaited<ReturnType<typeof newcomer>>;
type On = Parameters<typeof newcomer>[1];

const server = "local.ducky.server";
const both = ["local.ducky.dashboard", server];
const broken = 'throw Error("broken");';

const withoutDashboard: [string, string][] = [
  ["existsSync(dashboardIn(join(releases, commit)))", "false"],
  ["await manager.stop(labels.dashboard);", ""],
  ["await manager.forget(labels.dashboard)", "false"],
];

// The release script of an older version, with these changes. Without them, it is the one of a
// version from before the dashboard, which knows one service.
export function older(f: Newcomer, changes = withoutDashboard) {
  const folder = join(f.root, "older");
  mkdirSync(folder);
  for (const name of readdirSync(f.ducky))
    if (name === "deploy")
      cpSync(join(f.ducky, name), join(folder, name), { recursive: true });
    else symlinkSync(join(f.ducky, name), join(folder, name));
  const script = join(folder, "deploy/release.mjs");
  const text = readFileSync(script, "utf8");
  const changed = changes.reduce((now, [one, other]) => {
    assert.ok(now.includes(one), one);
    return now.replace(one, other);
  }, text);
  writeFileSync(script, changed);
  return script;
}

const script = (f: Newcomer) => join(f.ducky, "deploy/release.mjs");

async function installed(t: TestContext, on: On, how = {}) {
  const f = await newcomer(t, on);
  f.publish("one", how);
  const done = await f.setup();
  assert.ok(done.ok, done.text);
  return f;
}

export async function updatesFromOlder(t: TestContext, on?: On) {
  const f = await installed(t, on, { old: true });
  assert.deepEqual(f.loaded(), [server]);
  // The script of the older version knows one service, and keeps it when the page fails.
  const before = older(f);
  f.publish("two", { brokenPage: broken });
  const failed = await f.start(before, ["latest"], {
    DUCKY_RELEASE_SECONDS: "4",
  }).done;
  assert.equal(failed.ok, false, failed.text);
  assert.deepEqual([await f.page(), f.loaded()], ["one", [server]]);

  f.publish("three");
  const updated = await f.start(before, ["latest"]).done;
  assert.ok(updated.ok, updated.text);
  await until(() => f.loaded().length === 2);
  await f.shows("three");

  const back = await f.start(script(f), ["rollback"]).done;
  assert.ok(back.ok, back.text);
  assert.deepEqual([await f.page(), f.loaded()], ["one", [server]]);
  const again = await f.start(script(f), ["latest"]).done;
  assert.ok(again.ok, again.text);
  assert.deepEqual([await f.page(), f.loaded().sort()], ["three", both]);
  const last = await f.start(script(f), ["rollback"]).done;
  assert.ok(last.ok, last.text);
  assert.deepEqual(f.loaded(), [server]);
  return f;
}

export async function goesBackWithBoth(t: TestContext, on?: On) {
  const f = await installed(t, on);
  f.publish("two", { brokenPage: broken });
  const failed = await f.start(script(f), [], {
    DUCKY_RELEASE_SECONDS: "8",
  }).done;
  assert.equal(failed.ok, false);
  assert.match(failed.text, /does not answer.* is live again/);
  assert.equal(await f.page(), "one");
  assert.deepEqual(f.loaded().sort(), both);
}
