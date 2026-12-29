import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sameModel } from "./same-model.ts";

type Settings = Parameters<typeof sameModel>[0];

const of = (more: Partial<Settings> = {}): Settings => ({
  ...{ orchestrator: "paseo", provider: "claude", account: "work" },
  ...more,
});

const unknown = () => undefined;

test("Two defaults are the same only with the same tool and account", () => {
  assert.equal(sameModel(of(), of(), unknown), true);
  for (const other of [
    of({ account: "home" }),
    of({ orchestrator: "orca" }),
    of({ provider: "codex" }),
  ])
    assert.equal(sameModel(of(), other, unknown), false);
});

test("The same chosen model is the same, with any tool and account", () => {
  const chosen = of({ model: "opus" });
  const other = of({ model: "opus", orchestrator: "orca", account: "home" });
  assert.equal(sameModel(chosen, other, unknown), true);
  assert.equal(sameModel(chosen, of({ model: "sonnet" }), unknown), false);
});

test("A default is the same as a chosen model that it really used", () => {
  const real = ({ model }: Settings) =>
    model ? "fake-one-20260101" : "fake-one[1m]";
  assert.equal(sameModel(of(), of({ model: "one" }), real), true);
  const other = ({ model }: Settings) => (model ? "fake-two" : "fake-one");
  assert.equal(sameModel(of(), of({ model: "two" }), other), false);
});

test("A model that nobody knows says nothing", () => {
  const real = ({ model }: Settings) => model;
  assert.equal(sameModel(of(), of({ model: "one" }), real), false);
  assert.equal(sameModel(of({ model: "one" }), of(), real), false);
});
