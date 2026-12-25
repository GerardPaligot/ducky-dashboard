import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createSizes } from "./sizes.ts";

test("Folders are measured one at a time, and one that fails stops no other", async () => {
  const asked: { path: string; answer(size?: number): void }[] = [];
  const sizes = createSizes(
    (path) =>
      new Promise((resolve, reject) =>
        asked.push({
          path,
          answer: (size) =>
            size === undefined ? reject(Error("secret")) : resolve(size),
        }),
      ),
  );
  const answer = async (size?: number) => {
    asked.at(-1)!.answer(size);
    await setImmediate();
  };
  sizes.follow(["/a", "/b", "/c"]);
  assert.deepEqual(sizes.read(), { sizes: {}, measuring: true });
  assert.deepEqual(
    asked.map((a) => a.path),
    ["/a"],
  );
  await answer(1);
  assert.deepEqual(sizes.read(), { sizes: { "/a": 1 }, measuring: true });
  await answer();
  assert.deepEqual(sizes.read().sizes, { "/a": 1, "/b": null });
  assert.equal(sizes.of("/b"), undefined);

  // A known folder is not measured again, and one that left is forgotten.
  sizes.follow(["/a", "/d"]);
  await answer(3);
  await answer(4);
  assert.deepEqual(sizes.read(), {
    sizes: { "/a": 1, "/d": 4 },
    measuring: false,
  });
  assert.deepEqual(
    asked.map((a) => a.path),
    ["/a", "/b", "/c", "/d"],
  );
});
