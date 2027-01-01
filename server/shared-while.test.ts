import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sharedWhile } from "./shared-while.ts";

test("Checks that overlap read once, and a later one reads again", async () => {
  let reads = 0;
  let change = 0;
  const shared = sharedWhile(
    async () => ++reads,
    () => change,
  );
  const check = () => shared((read) => read());
  assert.deepEqual(await Promise.all([check(), check()]), [1, 1]);
  assert.equal(await check(), 2);
  const held = Promise.withResolvers<void>();
  const first = shared(async (read) => {
    const found = await read();
    await held.promise;
    return found;
  });
  assert.equal(await check(), 3);
  change++;
  assert.equal(await check(), 4);
  held.resolve();
  assert.equal(await first, 3);
});
