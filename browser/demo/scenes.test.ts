import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openScene, scenes } from "./scenes.ts";
import { read } from "./state.ts";

test("Each scene opens another state at once, and plays nothing after it", (t) => {
  const timer = t.mock.method(globalThis, "setTimeout", () => {
    throw Error("A scene waits.");
  });
  for (const name of Object.keys(scenes)) {
    const before = JSON.stringify(read());
    openScene("?demo=" + name);
    assert.notEqual(JSON.stringify(read()), before, name);
  }
  assert.equal(timer.mock.callCount(), 0);
});

test("The demo without a scene stays as it is, and a wrong name is an error", () => {
  const before = JSON.stringify(read());
  for (const search of ["?demo", "?demo=", ""]) openScene(search);
  assert.equal(JSON.stringify(read()), before);
  assert.throws(() => openScene("?demo=nothing"), /no scene nothing/);
});
