import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { criteriaOf } from "./criteria.ts";

test("The criteria are the points under their heading, whatever its style", () => {
  for (const heading of [
    "## Success criteria",
    "### success Criteria:",
    "**Success criteria**",
    "**Success criteria:**",
    "**Success criteria**:",
  ])
    assert.deepEqual(
      criteriaOf(`Text\n- not this\n${heading}\n* One\n* Two`),
      ["One", "Two"],
      heading,
    );
  const next = (heading: string) => `${heading}\n- Not this`;
  assert.deepEqual(
    criteriaOf(`**Success criteria**\n- One\n\n${next("**Notes**")}`),
    ["One"],
  );
  assert.deepEqual(
    criteriaOf(
      `## Success criteria\n### Page\n- One\n**Phone**\n- Two\n${next("## Notes")}`,
    ),
    ["One", "Two"],
  );
});

test("Every sign of a point counts, and a line in italics is not an end", () => {
  assert.deepEqual(
    criteriaOf(
      "**Success criteria**\r\n\r\n*Which*\r\n- One\r\n* Two\r\n\r\n*Work*\r\n• Three\r\n1. Four\r\n- [ ] Five\r\n- [x] Six",
    ),
    ["One", "Two", "Three", "Four", "Five", "Six"],
  );
});

test("A deeper point and a wrapped line belong to the point above", () => {
  assert.deepEqual(
    criteriaOf(
      "## Success criteria\n  - One\n    goes on\n    - deeper\n  - Two\nA sentence.",
    ),
    ["One goes on deeper", "Two"],
  );
});

test("Without a heading or without a point, there is no list", () => {
  for (const text of [
    undefined,
    "",
    "- One",
    "Success criteria\n- One",
    "## Success criteria\nIt works.",
    "It has success criteria\n- One",
  ])
    assert.equal(criteriaOf(text), undefined, text);
});

test("An indented line after a sentence of its own belongs to no point", () => {
  const text =
    "## Success criteria\n\n- It is fast.\n\nMore words.\n  Another line.";
  assert.deepEqual(criteriaOf(text), ["It is fast."]);
});
