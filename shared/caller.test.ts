import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readAction, readCaller, writeCaller } from "./caller.ts";

const agent = (id: string, tool = "orca") => ({ tool, id });
const many = (count: number) =>
  Array.from({ length: count }, (_, i) => agent("a" + i));

test("What the command says about its agents survives the trip", () => {
  for (const [signs, text] of [
    [{ agents: [], unclear: false }, "none"],
    [{ agents: [], unclear: true }, "unclear"],
    [{ agents: [], unclear: false, terminal: "orca" }, "orca:"],
    [
      { agents: [agent("a_1-b"), agent("c", "paseo")], unclear: false },
      "orca:a_1-b paseo:c",
    ],
    [{ agents: many(8), unclear: false }, undefined],
  ] as const) {
    const written = writeCaller({ ...signs, agents: [...signs.agents] });
    if (text) assert.equal(written, text);
    assert.deepEqual(readCaller(written), signs);
  }
});

test("An ID that cannot be sent makes it unclear, unless another one can", () => {
  const unclear = false;
  const wrong = [agent("a b"), agent(""), agent("a".repeat(101))];
  for (const one of wrong)
    assert.equal(writeCaller({ agents: [one], unclear }), "unclear");
  assert.equal(
    writeCaller({ agents: [...wrong, agent("a")], unclear }),
    "orca:a",
  );
  // One of them can be a bot.
  assert.equal(writeCaller({ agents: many(9), unclear }), "unclear");
});

test("A header of another form gives nothing", () => {
  const nine = many(9).map(({ id }) => "orca:" + id);
  for (const text of [
    ...[undefined, "", "None", "orca", ":", ":a", "orca:a  orca:b"],
    ...[
      "orca:a none",
      "orca: orca:a",
      "Orca:a",
      "orca:a/b",
      "orca:" + "a".repeat(101),
    ],
    ...[["orca:a"], nine.join(" ")],
  ])
    assert.equal(readCaller(text), undefined, String(text));
});

test("An action without a good name is another one", () => {
  assert.equal(readAction("pair"), "pair");
  assert.equal(readAction("a-b"), "a-b");
  for (const name of [undefined, "", "Pair", "a b", "-a", "a".repeat(21)])
    assert.equal(readAction(name), "other");
});
