import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Each list names every file of its folder, one per line, in alphabetical order.
const line = /from "\.\/([\w-]+)\.tsx?";$/;
const lists = [
  { file: "server/routes/index.ts", line },
  { file: "browser/demo/routes/index.ts", line },
  { file: "browser/panels/index.ts", line },
];

for (const { file, line } of lists)
  test(`${file} has one line for each file, in alphabetical order`, () => {
    const at = new URL("../" + file, import.meta.url);
    const named = readFileSync(at, "utf8")
      .split("\n")
      .flatMap((row) => row.match(line)?.[1] ?? []);
    const files = readdirSync(new URL(".", at))
      .filter((name) => !/^index\.|\.test\./.test(name))
      .map((name) => name.replace(/\.\w+$/, ""));
    assert.ok(named.length > 1);
    assert.deepEqual(named, files.toSorted());
  });
