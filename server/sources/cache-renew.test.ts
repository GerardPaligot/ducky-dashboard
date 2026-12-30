import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cached, quietly, waits } from "./cache.ts";

// A read whose answers the test gives, one for each call.
function source() {
  const asked: PromiseWithResolvers<string>[] = [];
  const get = cached(() => {
    asked.push(Promise.withResolvers<string>());
    return asked.at(-1)!.promise;
  }, 60);
  return { get, asked };
}

test("A read from before a renew is ignored, and only an action waits for the new one", async () => {
  const { get, asked } = source();
  const first = get();
  asked[0].resolve("before");
  assert.equal(await first, "before");

  get.renew();
  assert.equal(asked.length, 2);
  // After an action, a page gets what it has, and an action waits.
  assert.equal(
    await waits.run({ touched: true }, () => get(quietly)),
    "before",
  );
  const action = get();
  const full = get(quietly);
  asked[1].resolve("after");
  assert.equal(await action, "after");
  assert.equal(await full, "after");
  assert.equal(asked.length, 2);
});

test("A read that still runs at a renew does not take the place of the new one", async () => {
  const { get, asked } = source();
  const old = get();
  get.renew();
  asked[1].resolve("after");
  asked[0].resolve("before");
  await old;
  assert.equal(await get(), "after");
});
