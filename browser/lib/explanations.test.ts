import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { explanations, type Explanation } from "./explanations.ts";
import { codeOf } from "../../services/index.ts";
import { guideAt, home } from "./guide.ts";

const read = (path: string) =>
  readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("an explanation is short, and its chapter is in the guide", () => {
  const chapters = new Set(
    [...read("docs/guide.md").matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
      title!
        .toLowerCase()
        .replace(/[^\w\- ]/g, "")
        .replaceAll(" ", "-"),
    ),
  );
  for (const [id, { chapter, text }] of Object.entries<Explanation>(
    explanations,
  )) {
    const { length } = text.split(/\s+/);
    assert.ok(length <= 40, `${id} has ${length} words`);
    if (chapter) assert.ok(chapters.has(chapter), `${id}: ${chapter}`);
  }
});

test("the guide is in the repository of Ducky", () => {
  assert.ok(JSON.parse(read("package.json")).repository.endsWith(":" + home));
  assert.equal(
    guideAt("a"),
    codeOf(home).fileUrl(home, "docs/guide.md") + "#a",
  );
});
