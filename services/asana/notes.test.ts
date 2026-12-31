import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { criteriaIn } from "./notes.ts";

test("The criteria of an Asana task come from its HTML", () => {
  const list =
    "<ul><li>One &amp; more</li><li>Two<ul><li>deeper</li></ul></li></ul>";
  for (const heading of [
    "<h2>Success criteria</h2>",
    "<strong>Success criteria</strong>\n",
    "\n<strong>Success criteria:</strong>\n",
  ])
    assert.deepEqual(
      criteriaIn({
        html_notes: `<body>Text${heading.startsWith("<strong") ? "\n" : ""}${heading}<em>Page</em>${list}<em>Phone</em><ol><li>Three</li></ol></body>`,
        notes: "Not read",
      }),
      ["One & more", "Two deeper", "Three"],
      heading,
    );
  assert.deepEqual(criteriaIn({ notes: "## Success criteria\n- One" }), [
    "One",
  ]);
  assert.equal(criteriaIn({ html_notes: "<body>Text</body>" }), undefined);
});
