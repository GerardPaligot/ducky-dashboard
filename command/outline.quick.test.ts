import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { outline } from "./outline.ts";

test("An answer has one line for each value, and no character that moves the cursor", () => {
  assert.deepEqual(
    outline({
      botId: "a",
      done: true,
      names: ["one", "two\u001b[2J"],
      none: [],
      steps: [{ id: "x", at: { day: 1 } }, { id: "y" }],
      text: "first\nsecond",
      gone: null,
    }),
    [
      ...["Bot id: a", "Done: yes", "Names: one, two[2J", "None: none"],
      ...["Steps", "  - Id: x", "    At", "      Day: 1", "  - Id: y"],
      ...["Text", "  first", "  second"],
    ],
  );
});
