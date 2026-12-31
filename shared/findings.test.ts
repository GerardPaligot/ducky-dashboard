import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { findingOf, type Findings } from "./findings.ts";
import { justEnded, pull } from "./launches.fixture.ts";

const found: Findings = {
  head: "a".repeat(40),
  threads: [
    { id: 1, resolved: false, comments: 1, answered: false, robot: true },
  ],
};

test("Nothing happened is said before two minutes only when the work was seen", () => {
  const { launch, work, shown, other } = justEnded({
    profile: "findings-fixer",
    revision: "a".repeat(40),
    findings: [{ id: 1, comments: 1 }],
  });
  const said = (more: object) =>
    findingOf(pull, found, {
      ...work,
      assignments: [{ ...launch, ...more }],
    })?.sent?.state;
  assert.equal(said({}), "working");
  assert.equal(said({ shown: other }), "working");
  assert.equal(said({ shown }), "nothing");
});
