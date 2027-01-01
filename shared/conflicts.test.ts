import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixesOf, settledFix } from "./conflicts.ts";
import { justEnded, url } from "./launches.fixture.ts";
import { type PR } from "./schema/pulls.ts";

const pr = (conflicts: boolean) => ({ url, number: 7, conflicts }) as PR;

test("Conflicts remain at once only when the work of that end was seen", () => {
  const { launch, work, shown, other } = justEnded();
  const said = (more: object) =>
    fixesOf([pr(true)], {
      ...work,
      assignments: [{ ...launch, ...more }],
    }).map((fix) => fix.state);
  assert.deepEqual(said({}), []);
  assert.deepEqual(said({ shown: other }), []);
  assert.deepEqual(said({ shown }), ["remain"]);
});

test("A fix without conflicts is done at once only when its work was seen", () => {
  const { launch, work, shown, other } = justEnded();
  const settled = (more: object) =>
    settledFix(pr(false), {
      ...work,
      assignments: [{ ...launch, ...more }],
    })?.done;
  assert.equal(settled({ shown: other }), undefined);
  assert.equal(settled({ shown }), true);
});
