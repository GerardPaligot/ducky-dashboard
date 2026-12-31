import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type SplitState } from "../shared/schema/splits.ts";
import {
  found,
  proposal,
  question,
  splitWorld,
  type SplitWorld,
} from "./splits.fixture.ts";

// What brings the split to each state, and what then goes on.
const ways: [SplitState["kind"], (s: SplitWorld) => Promise<unknown>][] = [
  ["research", (s) => s.refine()],
  ["questions", (s) => s.says({ ...found, questions: [question] })],
  ["splitting", (s) => s.clicks({ type: "answer", answers: ["All of them"] })],
  ["proposed", (s) => s.says(proposal())],
  ["running", (s) => s.clicks({ type: "approve" })],
  [
    "ending",
    async (s) => {
      for (const n of [1, 2, 3]) {
        await s.w.restart();
        await s.merges(n);
      }
    },
  ],
];

test("A restart in each state goes on, and starts nothing twice", async (t) => {
  const s = await splitWorld(t);
  for (const [kind, goOn] of ways) {
    await goOn(s);
    const before = await s.shown();
    assert.equal(before.state.kind, kind);
    const started = s.w.state.started.length;
    await s.w.restart();
    await s.look();
    assert.deepEqual(await s.shown(), before);
    assert.equal(s.w.state.started.length, started);
  }
  // The Assistant, the Architect and one agent for each part.
  assert.equal(s.w.state.started.length, 5);
  assert.equal(new Set(s.w.state.started.map((x) => x.requestId)).size, 5);
});
