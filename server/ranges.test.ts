import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { partOf } from "./ranges.ts";

test("A range is a part of the file", () => {
  const cases: [string | undefined, ReturnType<typeof partOf>][] = [
    [undefined, "whole"],
    ["bytes=0-1", { from: 0, to: 1 }],
    ["bytes=4-", { from: 4, to: 9 }],
    ["bytes=4-99", { from: 4, to: 9 }],
    ["bytes=9-9", { from: 9, to: 9 }],
    ["bytes=-3", { from: 7, to: 9 }],
    ["bytes=-99", { from: 0, to: 9 }],
    ["bytes=10-", "wrong"],
    ["bytes=-0", "wrong"],
    // A server ignores what it does not know.
    ["bytes=5-2", "whole"],
    ["bytes=-", "whole"],
    ["bytes=0-1,4-5", "whole"],
    ["lines=0-1", "whole"],
  ];
  for (const [header, part] of cases)
    assert.deepEqual(partOf(header, 10), part, header);
  assert.equal(partOf("bytes=0-", 0), "wrong");
});
