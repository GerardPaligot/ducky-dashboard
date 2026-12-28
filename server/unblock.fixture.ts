import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { blockPath, openBlock } from "../shared/blocked.ts";
import { type Unblocking } from "../shared/schema/blocks.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { ask as askWith, keyOf } from "./final.fixture.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import { type World } from "./workflows.fixture.ts";

export const question = "Two tests fail at random. Must I run them again?";

// What the Chief of Staff can say, in short.
export const go: Unblocking = {
  ...{ answer: "answer", message: "Run them again.\nThen commit." },
  reason: "The rules of the project say so.",
};
export const asks: Unblocking = {
  ...{ answer: "ask", question: "Can the app forget the old photos?" },
  because: "loss",
  ...{ message: "Keep the old photos.", reason: "It deletes stored data." },
};

export const setAnswerer = async (w: World, by: "you" | "lead") => {
  const request = { type: "answering", sourceId: w.root, by };
  const { status, body } = await w.post("workflows", request);
  assert.equal(status, 200, JSON.stringify(body));
};

// The agents that looked at a blocked one, in their order.
export const looks = (w: World) =>
  w.state.started.filter((s) => s.prompt.includes(blockPath));

// One of them reads what Ducky knows, or answers.
export const ask = (w: World, body?: object, key?: string) =>
  askWith(w, body, key ?? keyOf(looks(w).at(-1)!.prompt), blockPath);

// The last one answers, and ends.
export async function answer(w: World, value: Unblocking = go) {
  const { status, body } = await ask(w, value);
  assert.equal(status, 200, JSON.stringify(body));
  w.end(w.agent(looks(w).at(-1)!.requestId));
}

// The step of a plan at work, whose agent ends its turn with a question and no commit.
export async function planned(
  t: TestContext,
  {
    by = "lead",
    prepare,
    settings,
  }: {
    by?: "you" | "lead";
    // Runs before the plan.
    prepare?: (w: World) => unknown;
    settings?: Partial<Workflow>;
  } = {},
) {
  const l = await leadWorld(t, {
    ...{ openPR: true, review: undefined },
    ...settings,
  });
  if (by === "lead") await setAnswerer(l.w, by);
  await prepare?.(l.w);
  await l.run([step(1, { direction: "Keep the change small." })]);
  const { launchId } = await l.step(1);
  const { w } = l;
  return Object.assign(l, {
    id: launchId,
    author: w.agent(launchId),
    // The agent of the task ends its turn with these words.
    stops(text = question) {
      w.state.answers[w.agent(launchId)] = text;
      w.end(w.agent(launchId));
    },
    // What the page gets.
    task: () => w.run(launchId),
    async block() {
      return (await w.run(launchId)).blocks?.at(-1);
    },
    // Where the open one is, and what the task says.
    async at() {
      const run = await w.run(launchId);
      const { state } = run;
      return [
        openBlock(run)?.state.kind,
        state.kind + ("step" in state ? " " + state.step : ""),
        "reason" in state ? state.reason : "note" in state ? state.note : "",
      ];
    },
    async reply(text = "Run them again.") {
      const block = (await w.run(launchId)).blocks!.at(-1)!.id;
      const request = { type: "answer", id: launchId, block, text };
      return (await w.post("workflows", request)).status;
    },
  });
}

// Until the Chief of Staff looks.
export async function looking(...given: Parameters<typeof planned>) {
  const l = await planned(...given);
  l.stops();
  await l.look();
  assert.equal(looks(l.w).length, 1, JSON.stringify(await l.at()));
  return l;
}

export type Planned = Awaited<ReturnType<typeof planned>>;
