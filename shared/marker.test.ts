import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findingMark,
  launchesIn,
  markerOf,
  marksIn,
  partMark,
} from "./marker.ts";

const id = "00000000-0000-4000-8000-00000000000a";

test("A mark is found again in the text that an agent wrote", () => {
  const other = id.replace("a", "b");
  const text = `fix: one ${markerOf(id)} 🤖\n\ntest: two ${markerOf(other)} 🤖`;
  assert.deepEqual(launchesIn(text), [id, other]);
  assert.deepEqual(launchesIn(markerOf(id.toUpperCase())), [id]);
});

test("Another comment of HTML names no launch", () => {
  for (const text of ["", "fix: one 🤖", "<!-- ducky:me -->", `ducky:${id}`])
    assert.deepEqual(launchesIn(text), []);
});

test("The mark of a finding has its number and its kind, and the old one is still read", () => {
  const text = `fix: one ${findingMark(id, 3, "bug")} 🤖\nstyle: two ${findingMark(id, 12, "improvement")} 🤖\ntest: three ${markerOf(id)} 🤖`;
  assert.deepEqual(marksIn(text), [
    { launch: id, number: 3, kind: "bug" },
    { launch: id, number: 12, kind: "improvement" },
    { launch: id },
  ]);
  assert.deepEqual(launchesIn(text), [id, id, id]);
});

test("A mark with another kind, or a kind in plain text, is no mark", () => {
  for (const text of [
    `<!-- ducky:${id} 3 crash -->`,
    `<!-- ducky:${id} bug -->`,
    `<!-- ducky:${id} 0 bug -->`,
    `<!-- ducky:${id} 100 bug -->`,
    "bug 3 🤖",
  ])
    assert.deepEqual(marksIn(text), [], text);
});

test("A mark can have the part of its finding directly after it", () => {
  const improvement = findingMark(id, 2, "improvement");
  const text = `fix: one ${findingMark(id, 1, "bug")}${partMark("architecture")} 🤖\nstyle: two ${improvement} ${partMark("simplicity")} 🤖\nfix: three ${findingMark(id, 3, "bug")} 🤖`;
  assert.deepEqual(marksIn(text), [
    { launch: id, number: 1, kind: "bug", part: "architecture" },
    { launch: id, number: 2, kind: "improvement", part: "simplicity" },
    { launch: id, number: 3, kind: "bug" },
  ]);
  // The pattern of the releases before the parts.
  const older =
    /<!-- ducky:([0-9a-f-]{36})(?: ([1-9]\d?) (bug|test|improvement))? -->/gi;
  assert.deepEqual(
    [...text.matchAll(older)].map(([, , number, kind]) => [number, kind]),
    [
      ["1", "bug"],
      ["2", "improvement"],
      ["3", "bug"],
    ],
  );
});

test("A part in another place is not the part of a finding", () => {
  const mark = findingMark(id, 1, "bug");
  for (const text of [
    `simplicity: one ${mark} 🤖`,
    `${partMark("simplicity")} ${mark} 🤖`,
    `${mark} 🤖 ${partMark("simplicity")}`,
    `${mark}<!-- part:speed --> 🤖`,
  ])
    assert.deepEqual(marksIn(text), [{ launch: id, number: 1, kind: "bug" }]);
  // The mark of a launch alone names no finding, so it has no part.
  assert.deepEqual(marksIn(markerOf(id) + partMark("simplicity")), [
    { launch: id },
  ]);
});
