import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { findingMark, launchesIn, markerOf, marksIn } from "./marker.ts";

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
