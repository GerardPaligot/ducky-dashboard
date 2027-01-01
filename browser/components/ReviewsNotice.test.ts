import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { ReviewsNotice } from "./ReviewsNotice.tsx";

const shown = (reviews?: Snapshot["reviews"]) =>
  renderToStaticMarkup(
    createElement(ReviewsNotice, { data: { reviews } as Snapshot }),
  );

test("A failed read of the review requests is said, with the age of what shows", () => {
  assert.equal(shown(), "");
  assert.equal(shown({ readAt: "2026-01-01T00:00:00.000Z" }), "");
  assert.match(shown({ problem: "No answer." }), /No answer\./);
  assert.doesNotMatch(shown({ problem: "No answer." }), /that it read/);
  assert.match(
    shown({ problem: "No answer.", readAt: "2026-01-01T00:00:00.000Z" }),
    /that it read/,
  );
});
