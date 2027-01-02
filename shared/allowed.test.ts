import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedText, changeLine, valueIn } from "./allowed.ts";
import { type Allowed } from "./schema/setup.ts";

const limit: Allowed = { kind: "number", min: 1, max: 10, words: ["none"] };
const bots: Allowed = { kind: "list", most: 2, of: ["Reader", "Judge", "C"] };
const merger: Allowed = {
  ...{ kind: "choice" },
  of: [
    { value: "you", name: "You" },
    { value: "lead", name: "The Chief of Staff" },
  ],
};

test("The words of the owner become a value, whatever their capitals", () => {
  const value = (allowed: Allowed, ...words: string[]) =>
    valueIn(allowed, "X", words);
  assert.deepEqual(value(limit, "04"), { value: "4" });
  assert.deepEqual(value(limit, "None"), { value: "none" });
  assert.deepEqual(value(merger, "the chief of staff"), { value: "lead" });
  assert.deepEqual(value(bots, "judge", "Reader"), {
    value: ["Judge", "Reader"],
  });
  assert.deepEqual(value(bots, "Judge", "judge"), { value: ["Judge"] });
  assert.deepEqual(value(bots, "none"), { value: [] });
  assert.deepEqual(value({ kind: "list", most: 2 }, "docs/**"), {
    value: ["docs/**"],
  });
});

test("A wrong value gets the allowed ones, and the closest name", () => {
  const problem = (allowed: Allowed, ...words: string[]) => {
    const found = valueIn(allowed, "Limit", words);
    return "problem" in found ? found.problem : undefined;
  };
  for (const word of ["0", "11", "-1", "4.5", "many"])
    assert.equal(
      problem(limit, word),
      `Limit cannot be ${word}. Allowed: 1 to 10, none.`,
    );
  assert.equal(
    problem(merger, "leed"),
    "Limit cannot be leed. Did you mean lead? Allowed: you, lead (The Chief of Staff).",
  );
  assert.match(problem(bots, "Reader", "Jugde")!, /Did you mean Judge\?/);
  assert.match(problem(bots, "Reader", "Judge", "C")!, /up to 2 of/);
  assert.match(problem(limit)!, /^Give one value for Limit\./);
  assert.match(problem(merger, "you", "lead")!, /^Give one value/);
});

test("A change says both values, and none for an empty one", () => {
  assert.equal(changeLine("Review", [], ["A", "B"]), "Review: none → A, B");
});

test("allowedText says each form of value", () => {
  assert.equal(
    allowedText({
      kind: "choice",
      of: [
        { value: "on", name: "On" },
        { value: "off", name: "You open it" },
      ],
    }),
    "on, off (You open it)",
  );
  assert.equal(
    allowedText({ kind: "number", min: 1, max: 20, words: ["none"] }),
    "1 to 20, none",
  );
  assert.equal(
    allowedText({ kind: "list", most: 2, of: ["A", "B"] }),
    "up to 2 of A, B",
  );
  assert.equal(
    allowedText({ kind: "text", most: 60 }),
    "a text of up to 60 characters",
  );
});
