import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { computerRequest, onlyThere, withTool } from "./computers.ts";

// A computer as the page has it, with what only the service says about it.
const shown = {
  ...{ id: "computer-0a1b2c3d", name: "Studio", ssh: "studio", on: true },
  ...{ state: "ready", items: [{ what: "Git", ok: true }] },
};
const sent = { id: shown.id, name: "Studio", ssh: "studio", on: true };

test("Another choice of tools for a computer is a request that the service takes", () => {
  const cases = [
    [{ orca: "one" }, "paseo", true, { orca: "one", paseo: true }],
    [{ orca: "one", paseo: true }, "paseo", undefined, { orca: "one" }],
    [{ paseo: true }, "orca", onlyThere, { orca: onlyThere, paseo: true }],
  ] as const;
  for (const [tools, tool, use, expected] of cases) {
    const change = withTool({ ...shown, ...tools }, tool, use);
    const request = JSON.parse(
      JSON.stringify({ ...sent, ...tools, ...change }),
    );
    assert.deepEqual(computerRequest.parse(request), { ...sent, ...expected });
  }
});
