import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createChanges, share } from "./refresh.ts";

test("Many changes start one build before a page asks", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const ends: ((value: string) => void)[] = [];
  const changes = createChanges();
  const shared = share(
    () => new Promise<string>((resolve) => ends.push(resolve)),
    changes,
    { kept: true },
  );
  t.after(() => shared.close());
  const first = shared.show();
  ends[0]("first");
  await first;
  await setImmediate();
  for (let i = 0; i < 40; i++) changes.add({ kind: "projects", ids: ["app"] });
  assert.equal(ends.length, 2);
  // The page gets one that has them all.
  const page = shared.show();
  assert.equal(ends.length, 3);
  ends[2]("all");
  assert.equal((await page).value, "all");
});
