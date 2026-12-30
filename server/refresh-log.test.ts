import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createRefreshLog, joined, timed } from "./refresh-log.ts";

test("One line says that refreshes are slow, and one that they are not", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const lines: string[] = [];
  const log = createRefreshLog((line) => lines.push(line));
  const refresh = (git: number, tasks: number) =>
    log.refresh(async () => {
      await timed("Git", async () => void (now += git));
      await timed("tasks", async () => void (now += tasks));
    });
  await refresh(100, 100);
  await refresh(4000, 3000);
  await refresh(6000, 1000);
  assert.deepEqual(lines, ["A refresh took 7 s. The slowest part: Git, 4 s."]);
  await refresh(100, 100);
  await refresh(100, 100);
  assert.deepEqual(lines.slice(1), ["A refresh takes less than 5 s again."]);
});

test("A call outside a refresh is not counted", async () => {
  assert.equal(await timed("Git", async () => 1), 1);
});

test("The wait for a read that started before the refresh counts too", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const lines: string[] = [];
  const read = Promise.withResolvers<void>();
  const started = timed("pull requests", () => read.promise);
  await createRefreshLog((line) => lines.push(line)).refresh(async () => {
    const waited = joined(started);
    now += 6000;
    read.resolve();
    await waited;
  });
  assert.deepEqual(lines, [
    "A refresh took 6 s. The slowest part: pull requests, 6 s.",
  ]);
});
