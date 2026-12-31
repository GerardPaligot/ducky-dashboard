import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error The scripts have no types.
import { problemsIn } from "./licences.mjs";

// The problems of a project with these files.
function check(files: Record<string, object>): string[] {
  const root = folder("licences");
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), JSON.stringify(content));
  }
  return problemsIn(root);
}

const lock = (packages: object) => ({
  "package-lock.json": { packages: { "": { name: "sample" }, ...packages } },
});

// CI runs the check here, for the real packages.
test("Every package of Ducky has an accepted licence", () => {
  assert.deepEqual(
    problemsIn(fileURLToPath(new URL("..", import.meta.url))),
    [],
  );
});

test("An accepted licence passes", () => {
  assert.deepEqual(check(lock({ "node_modules/a": { license: "MIT" } })), []);
});

test("Another licence is refused, also in a package of a package", () => {
  assert.deepEqual(
    check(
      lock({
        "node_modules/a": { license: "MIT" },
        "node_modules/a/node_modules/b": { license: "GPL-3.0-only" },
        "node_modules/c": { license: "(MIT OR GPL-3.0-only)" },
      }),
    ),
    [
      'package-lock.json: node_modules/a/node_modules/b has the licence "GPL-3.0-only", which is not in the list of scripts/licences.mjs.',
      'package-lock.json: node_modules/c has the licence "(MIT OR GPL-3.0-only)", which is not in the list of scripts/licences.mjs.',
    ],
  );
});

test("A package without a licence is refused", () => {
  assert.deepEqual(check(lock({ "node_modules/a": { version: "1.0.0" } })), [
    "package-lock.json: node_modules/a names no licence.",
  ]);
});

test("Each lock file of the project is read, but not those of the packages", () => {
  const bad = { packages: { "node_modules/a": { license: "GPL-3.0-only" } } };
  assert.deepEqual(
    check({
      ...lock({}),
      "relay/package-lock.json": bad,
      "relay/node_modules/b/package-lock.json": bad,
    }),
    [
      'relay/package-lock.json: node_modules/a has the licence "GPL-3.0-only", which is not in the list of scripts/licences.mjs.',
    ],
  );
});

test("A folder of the project needs no licence", () => {
  assert.deepEqual(
    check(lock({ relay: {}, "node_modules/relay": { link: true } })),
    [],
  );
});

test("A check that can read no package does not pass", () => {
  assert.deepEqual(check({}), ["There is no package-lock.json to read."]);
  assert.deepEqual(check({ "package-lock.json": { lockfileVersion: 1 } }), [
    "package-lock.json has no list of packages. Write it again with npm.",
  ]);
});
