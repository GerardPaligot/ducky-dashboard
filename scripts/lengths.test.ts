import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

type Listed = Record<string, { lines: number; why: string }>;
const why = "It was long before the limit.";

// The files with their number of lines, and the list.
function check(files: Record<string, number>, listed: Listed = {}) {
  const f = world();
  f.noGit();
  for (const [name, lines] of Object.entries(files))
    f.write(name, "a\n".repeat(lines));
  f.write("scripts/long-files.json", JSON.stringify(listed));
  const { status, stderr } = f.run("lengths.mjs", []);
  return { status, lines: stderr.split("\n").filter(Boolean) };
}

test("A file that is too long is refused, with what to do", () => {
  const { status, lines } = check({
    "server/x.ts": 912,
    "proofs/lib/y.test.mjs": 801,
    "vite.config.ts": 900,
  });
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    "proofs/lib/y.test.mjs has 801 lines, and the limit is 800. Move one subject to a file of its own, such as proofs/lib/y-<subject>.test.mjs.",
    "server/x.ts has 912 lines, and the limit is 800. Move one subject to a file of its own, such as server/x-<subject>.ts.",
    "vite.config.ts has 900 lines, and the limit is 800. Move one subject to a file of its own, such as vite-<subject>.config.ts.",
  ]);
});

test("Exactly 800 lines pass, without Git", () => {
  assert.deepEqual(check({ "server/x.ts": 800 }), { status: 0, lines: [] });
});

test("What is not code of the repository can be long", () => {
  const files = {
    "docs/guide.md": 2000,
    "dist/page.js": 2000,
    "proofs/output/costs/page.js": 2000,
    "deploy/node_modules/other/index.js": 2000,
  };
  assert.deepEqual(check(files), { status: 0, lines: [] });
});

test("A listed file can only get shorter", () => {
  const listed = { "server/x.test.ts": { lines: 912, why } };
  const { status, lines } = check({ "server/x.test.ts": 913 }, listed);
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    "server/x.test.ts has 913 lines, and had 912. It can only get shorter. Put the new part in a file of its own.",
  ]);
  for (const length of [912, 850])
    assert.equal(check({ "server/x.test.ts": length }, listed).status, 0);
});

test("A listed file that is short or gone leaves the list", () => {
  const { status, lines } = check(
    { "server/x.ts": 800 },
    { "server/x.ts": { lines: 912, why }, "server/y.ts": { lines: 900, why } },
  );
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    "Remove server/x.ts from scripts/long-files.json: it does not need it any more.",
    "Remove server/y.ts from scripts/long-files.json: it does not need it any more.",
  ]);
});

test("A listed file needs a reason", () => {
  const { status, lines } = check(
    { "server/x.ts": 900 },
    { "server/x.ts": { lines: 900, why: " " } },
  );
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    "Say in scripts/long-files.json why server/x.ts is longer than 800 lines.",
  ]);
});
