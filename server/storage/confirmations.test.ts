import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { type Confirmation } from "./confirmations.ts";
import { openStores } from "./index.ts";

const now = Date.parse("2026-01-31T00:00:00Z");
const minute = 60_000;
const at = (time: number) => new Date(time).toISOString();

const given = (code: string, more: Partial<Confirmation> = {}) => ({
  ...{ code, action: "merge", projectId: "p", target: "pull 1" },
  ...{ state: "shown" as const, givenAt: at(now), input: { a: 1, b: 2 } },
  ...{ ids: { launch: "l" }, path: "/api/merge", request: { text: "long" } },
  shown: {
    ...{ title: "Merges", lines: [], warnings: [] },
    prompts: [{ name: "start", text: "long" }],
  },
  ...{ seen: {}, done: "Merged." },
  ...more,
});

test("A code is taken once, and its result stays after a restart", () => {
  const path = join(folder("confirmations"), "db.sqlite");
  const stores = openStores(path);
  const { confirmations: codes } = stores;
  codes.add(given("A"));
  codes.add(given("B"));
  assert.deepEqual(codes.get("A"), given("A"));
  assert.deepEqual(
    [codes.take("A", now + 1), codes.take("A", now + 2)],
    [true, false],
  );
  assert.equal(codes.take("C", now), false);
  // The order of the fields says nothing.
  const same = { action: "merge", projectId: "p", input: { b: 2, a: 1 } };
  assert.equal(codes.recent(same, now + minute)?.code, "A");
  assert.equal(codes.recent(same, now + 16 * minute), undefined);
  for (const other of [{ input: {} }, { action: "start" }, { projectId: "q" }])
    assert.equal(codes.recent({ ...same, ...other }, now + minute), undefined);
  // Nobody confirmed this one.
  codes.add(given("D", { action: "start" }));
  assert.equal(
    codes.recent({ ...same, action: "start" }, now + minute),
    undefined,
  );
  assert.equal(codes.takenSince("pull 1", at(now)), true);
  assert.equal(codes.takenSince("pull 1", at(now + 1)), false);
  assert.equal(codes.takenSince("pull 2", at(now)), false);
  const outcome = { state: "done" as const, says: "Merged.", ids: {} };
  codes.end("A", { state: "done", outcome }, now + 3);
  stores.close();

  const again = openStores(path);
  const known = again.confirmations.get("A")!;
  assert.equal(known.state, "done");
  assert.deepEqual(known.outcome, outcome);
  // Nothing needs the prompt any more.
  assert.equal(known.request, undefined);
  assert.equal(known.shown.prompts, undefined);
  again.close();
});

test("A prompt goes with its code, and the row a day later", () => {
  const { close, confirmations: codes } = openStores();
  codes.add(given("A"));
  codes.clean(now + 14 * minute);
  assert.ok(codes.get("A")!.request);
  codes.clean(now + 15 * minute);
  assert.equal(codes.get("A")!.request, undefined);
  assert.equal(codes.get("A")!.shown.prompts, undefined);
  codes.clean(now + 15 * minute + 24 * 60 * minute);
  assert.equal(codes.get("A"), undefined);
  close();
});
