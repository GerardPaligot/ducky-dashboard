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
  const own = (id: string) => ({ id, sourceIds: ["/app"] });
  sizes.follow([own("/a"), own("/b"), own("/c")]);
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
  sizes.follow([own("/a"), own("/d")]);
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

test("The list of one project forgets only its own folders", async () => {
  const measured: string[] = [];
  const sizes = createSizes(async (path) => {
    measured.push(path);
    return 1;
  });
  const row = (id: string, ...sourceIds: string[]) => ({ id, sourceIds });
  sizes.follow([
    row("/a", "/app"),
    row("/n", "/notes"),
    row("/s", "/app", "/notes"),
  ]);
  await setImmediate();
  sizes.follow([row("/b", "/app")], "/app");
  await setImmediate();
  assert.deepEqual(sizes.read().sizes, { "/n": 1, "/b": 1 });
  sizes.follow([row("/n", "/notes")]);
  assert.deepEqual(sizes.read().sizes, { "/n": 1 });
  assert.deepEqual(measured, ["/a", "/n", "/s", "/b"]);
});
