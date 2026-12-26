import "../testing/setup.ts";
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
  const own = (id: string) => ({
    ...{ id, sourceIds: ["/app"] },
    group: "safe" as const,
  });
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
  const row = (id: string, ...sourceIds: string[]) => ({
    ...{ id, sourceIds },
    group: "safe" as const,
  });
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

test("The other folders wait for the safe ones, and until a page asks for them", async () => {
  const asked: string[] = [];
  let answer = (_size: number) => {};
  const sizes = createSizes((path) => {
    asked.push(path);
    return new Promise((resolve) => (answer = resolve));
  });
  const done = async (size: number) => {
    answer(size);
    await setImmediate();
  };
  const row = (id: string, group: "safe" | "risk") => ({
    ...{ id, group, sourceIds: ["/app"] },
  });
  sizes.follow([row("/a", "risk"), row("/b", "safe"), row("/c", "risk")]);
  assert.equal(sizes.read().measuring, true);
  await done(2);
  assert.deepEqual(sizes.read(), { sizes: { "/b": 2 }, measuring: false });
  assert.deepEqual(asked, ["/b"]);

  assert.deepEqual(sizes.read(true), { sizes: { "/b": 2 }, measuring: true });
  // The page that only wants the safe ones does not wait for these.
  assert.equal(sizes.read().measuring, false);
  // A safe one that arrives goes before the ones that wait.
  sizes.follow([
    ...[row("/a", "risk"), row("/b", "safe"), row("/c", "risk")],
    row("/d", "safe"),
  ]);
  await done(1);
  await done(4);
  await done(3);
  assert.deepEqual(sizes.read(true), {
    sizes: { "/a": 1, "/b": 2, "/c": 3, "/d": 4 },
    measuring: false,
  });
  assert.deepEqual(asked, ["/b", "/a", "/d", "/c"]);

  // Only the one that becomes safe is measured again.
  sizes.follow([row("/a", "safe"), row("/b", "risk"), row("/c", "risk")]);
  assert.deepEqual(sizes.read(), {
    sizes: { "/b": 2, "/c": 3 },
    measuring: true,
  });
  await done(5);
  assert.deepEqual(sizes.read().sizes, { "/a": 5, "/b": 2, "/c": 3 });
  assert.deepEqual(asked.slice(4), ["/a"]);
});

test("A size that was read before a folder became safe is not its size", async () => {
  const answers: ((size: number) => void)[] = [];
  const sizes = createSizes(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  const row = (group: "safe" | "risk") => ({
    ...{ id: "/a", group, sourceIds: ["/app"] },
  });
  sizes.follow([row("risk")]);
  sizes.read(true);
  sizes.follow([row("safe")]);
  answers[0](1);
  await setImmediate();
  assert.deepEqual(sizes.read(), { sizes: {}, measuring: true });
  answers[1](2);
  await setImmediate();
  assert.deepEqual(sizes.read(), { sizes: { "/a": 2 }, measuring: false });
});
