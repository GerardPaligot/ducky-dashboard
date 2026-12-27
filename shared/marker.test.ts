import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchesIn, markerOf } from "./marker.ts";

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
