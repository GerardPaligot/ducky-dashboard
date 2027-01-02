import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { closest, unknownName } from "./closest.ts";

const names = ["Reviewer", "Architect", "Red Teamer"];

test("closest finds a name with a wrong letter", () => {
  for (const wanted of ["Reviwer", "reviewre", "REVIEWEr", "Revieweer"])
    assert.equal(closest(wanted, names), "Reviewer", wanted);
  assert.equal(closest("red-teamer", names), "Red Teamer");
});

test("closest gives nothing for a name that is far from all", () => {
  for (const wanted of ["Scribe", "x", ""])
    assert.equal(closest(wanted, names), undefined, wanted);
  // One letter of two is half of the name.
  assert.equal(closest("ab", ["ac"]), undefined);
});

test("unknownName says the closest name, and the list", () => {
  assert.equal(
    unknownName("bot", "Reviwer", names),
    "There is no bot with the name Reviwer here. Did you mean Reviewer? Choose one of these: Reviewer, Architect, Red Teamer.",
  );
  assert.equal(
    unknownName("bot", "Scribe", names),
    "There is no bot with the name Scribe here. Choose one of these: Reviewer, Architect, Red Teamer.",
  );
  assert.equal(unknownName("bot", "Scribe", []), "There is no bot here.");
});
