import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Each list names every file of its folder, one per line, in alphabetical order.
const line = /from "\.\/([\w-]+)\.tsx?";$/;
const lists: { file: string; line: RegExp; first?: string[] }[] = [
  { file: "server/routes/index.ts", line },
  { file: "browser/demo/routes/index.ts", line },
  { file: "browser/panels/index.ts", line },
  {
    file: "browser/styles/index.css",
    line: /^@import "\.\/([\w-]+)\.css";$/,
    // The styles that several features share. A feature can change them.
    first: ["theme", "base", "layout", "components", "dialogs", "forms"],
  },
];

for (const { file, line, first = [] } of lists)
  test(`${file} has one line for each file, in alphabetical order`, () => {
    const at = new URL("../" + file, import.meta.url);
    const named = readFileSync(at, "utf8")
      .split("\n")
      .flatMap((row) => row.match(line)?.[1] ?? []);
    const files = readdirSync(new URL(".", at))
      .filter((name) => !/^index\.|\.test\./.test(name))
      .map((name) => name.replace(/\.\w+$/, ""));
    assert.ok(named.length > 1);
    const own = files.filter((name) => !first.includes(name)).toSorted();
    assert.deepEqual(named, [...first, ...own]);
  });
