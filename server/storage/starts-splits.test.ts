import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  found,
  splitWorld,
  stateOf,
  type SplitWorld,
} from "../splits.fixture.ts";
import { backUp, databaseFormat, restore } from "./backups.ts";
import { openSplits } from "./splits.ts";

const copy = "copy.sqlite";

const save = (s: SplitWorld) => backUp(s.w.dbPath, copy);

const goBack = (s: SplitWorld) => s.w.restart(() => restore(s.w.dbPath, copy));

test("After a restore, a split goes on as the owner left it, and nothing starts twice", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  // The copy only has the proposal.
  save(s);
  await s.clicks({ type: "approve" });
  const { length } = s.w.state.started;
  const before = await s.shown();
  await goBack(s);
  await s.look();
  assert.deepEqual(await s.shown(), before);
  assert.equal(s.w.state.started.length, length);
  // The agents still find the text of their part.
  assert.equal(s.works().length, 3);

  save(s);
  await s.merges(1);
  assert.equal(await s.parts(), "1 done, 2 working, 3 waiting");
  const started = s.w.state.started.length;
  await goBack(s);
  await s.look();
  assert.equal(await s.parts(), "1 done, 2 working, 3 waiting");
  assert.equal(s.w.state.started.length, started);
});

test("After a restore, a whole task has its later state, and no second agent", async (t) => {
  const s = await splitWorld(t);
  const launch = await s.refine();
  await s.says(found);
  await s.says({ answer: "whole", reason: "It is one change." });
  const agents = () =>
    s.w.state.started.filter((x) => x.requestId === launch.requestId).length;
  // One copy from before the click, and one from before the start.
  save(s);
  await s.w.post("plans", { type: "pause", paused: true });
  s.w.pass(5);
  await s.clicks({ type: "whole" });
  const { build } = await s.shown();
  await goBack(s);
  const now = await s.shown();
  assert.equal(now.state.kind, "whole");
  assert.equal(now.build.since, build.since);
  assert.deepEqual(now.build.state.kind, build.state.kind);
  assert.equal(agents(), 0);

  save(s);
  await s.w.post("plans", { type: "pause", paused: false });
  await s.look();
  assert.equal(agents(), 1);
  await goBack(s);
  await s.w.post("plans", { type: "pause", paused: false });
  await s.look();
  assert.equal(agents(), 1);
  assert.equal(stateOf(await s.shown()), "over whole");
});

test("A task has one open split at most", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const store = openSplits(s.w.dbPath);
  t.after(() => store.close());
  const known = s.stored();
  assert.throws(
    () => store.save({ ...known, id: crypto.randomUUID() }),
    /already has a split/,
  );
  assert.deepEqual(store.list(), [known]);
  // Each refresh asks for all of them, and one that did not change is not checked again.
  assert.equal(store.list()[0], store.get(known.id));
  store.save({ ...known, version: known.version + 1 });
  assert.equal(store.list()[0].version, known.version + 1);
  // An older release does not open these data.
  assert.match(databaseFormat(s.w.dbPath), /"user_version":37/);
});
