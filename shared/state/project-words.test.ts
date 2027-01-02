import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutAgents } from "./project-words.ts";

test("Without an agent tool, the form names only what is left to read", () => {
  assert.match(
    withoutAgents({ list: true, code: true }),
    / You can still read the tasks and pull requests\.$/,
  );
  assert.equal(
    withoutAgents({ list: false, code: false }),
    "Nothing starts an agent.",
  );
});
