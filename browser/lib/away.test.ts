import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Activity } from "../../shared/schema/activity.ts";
import { missed, returned } from "./away.ts";

const minute = 60000;
const start = Date.parse("2026-03-01T08:00:00Z");
const change = (
  id: number,
  minutes: number,
  item = "Agent:" + id,
): Activity => ({
  id,
  at: new Date(start + minutes * minute).toISOString(),
  kind: "agent-finished",
  item,
  title: "Run " + id,
});

test("A short break is not an absence", () => {
  const first = returned(undefined, start);
  const back = returned(first, start + 10 * minute);
  assert.deepEqual(missed([change(1, 5)], back), []);
});

test("An absence shows what changed, and only that", () => {
  const back = returned({ last: start }, start + 60 * minute);
  const changes = [change(3, 70), change(2, 30), change(1, -5)];
  assert.deepEqual(
    missed(changes, back).map((a) => a.id),
    [2],
  );
  // Working in the page neither hides the list nor extends it.
  const later = returned(back, start + 65 * minute);
  assert.deepEqual(missed(changes, later), missed(changes, back));
});

test("A second absence adds to a list that was not dismissed", () => {
  const back = returned({ last: start }, start + 60 * minute);
  const again = returned(back, start + 180 * minute);
  assert.deepEqual(
    missed([change(2, 120), change(1, 30)], again).map((a) => a.id),
    [2, 1],
  );
});

test("An item appears once, with its latest change", () => {
  const back = returned({ last: start }, start + 60 * minute);
  assert.deepEqual(
    missed([change(2, 40, "Agent:x"), change(1, 20, "Agent:x")], back).map(
      (a) => a.id,
    ),
    [2],
  );
});
