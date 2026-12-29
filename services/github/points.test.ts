import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPoints } from "./points.ts";

const minute = 60_000;
const start = Date.UTC(2026, 0, 1, 10);

const headers = (left: number, until: number, resource = "graphql") =>
  new Map([
    ["x-ratelimit-resource", resource],
    ["x-ratelimit-limit", "5000"],
    ["x-ratelimit-remaining", String(left)],
    ["x-ratelimit-reset", String(until / 1000)],
  ]);

test("Few points left change the level, until the hour of GitHub starts again", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const points = createPoints();
  assert.deepEqual(points.status(), {
    ...{ level: "normal", left: undefined, limit: undefined },
    ...{ until: undefined, used: 0 },
  });
  const until = start + 30 * minute;
  for (const [left, level] of [
    [1500, "normal"],
    [1499, "saving"],
    [500, "saving"],
    [499, "reserve"],
    // An answer that is late does not give points back.
    [2000, "reserve"],
  ] as const) {
    points.hear(headers(left, until));
    assert.equal(points.status().level, level, String(left));
  }
  points.spend("Pulls", 7);
  assert.deepEqual(points.status(), {
    ...{ level: "reserve", left: 499, limit: 5000, used: 7 },
    until: new Date(until).toISOString(),
  });
  t.mock.timers.tick(30 * minute);
  assert.equal(points.level(), "normal");
  assert.equal(points.status().left, undefined);
});

test("With two counts of GitHub, the one with the fewest points decides", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const points = createPoints();
  points.hear(headers(400, start + 10 * minute));
  points.hear(headers(3000, start + 50 * minute));
  // Another interface of GitHub, which has a count of its own.
  points.hear(headers(3, start + 50 * minute, "core"));
  assert.equal(points.status().left, 400);
  t.mock.timers.tick(10 * minute);
  assert.equal(points.level(), "normal");
  assert.equal(points.status().left, 3000);
});

test("Each hour has one line of its own, without a name", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const points = createPoints();
  points.hear(headers(4000, start + 60 * minute));
  for (let i = 0; i < 59; i++) {
    points.spend("Pulls", 2);
    if (i % 5 === 0) points.spend("Issues", 5);
    t.mock.timers.tick(minute);
    assert.equal(points.hourly(), undefined);
  }
  t.mock.timers.tick(minute);
  points.hear(headers(4900, start + 120 * minute));
  assert.equal(
    points.hourly(),
    "4900 of 5000 points left until 2026-01-01T12:00:00.000Z · Ducky used about 178 · most for Pulls 118, Issues 60",
  );
  assert.equal(points.hourly(), undefined);
  points.spend("Health", 3);
  assert.equal(points.status().used, 3);
  t.mock.timers.tick(60 * minute);
  assert.equal(
    points.hourly(),
    "points left unknown · Ducky used about 3 · most for Health 3",
  );
});
