import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hueOf, letterOf } from "./project-look.ts";

test("an icon has the first letter or digit of the name", () => {
  for (const [name, letter] of [
    ["browser", "B"],
    ["  .dotfiles", "D"],
    ["#42 answers", "4"],
    ["🚀 Rocket", "R"],
    ["👩‍🚀 crew", "C"],
    ["(écran)", "É"],
    ["e\u0301cran", "É"],
    ["東京", "東"],
    ["🚀", "#"],
  ])
    assert.equal(letterOf(name), letter, name);
});

test("the color of an icon depends only on the ID", () => {
  // Written down, because it must stay the same in the next versions.
  assert.equal(hueOf("browser"), 40);
  assert.equal(hueOf("notes"), 206);
  const ids = Array.from({ length: 60 }, (_, i) => "project-" + i);
  const hues = ids.map(hueOf);
  assert(hues.every((h) => Number.isInteger(h) && h >= 0 && h < 360));
  assert(new Set(hues).size > 30);
});
