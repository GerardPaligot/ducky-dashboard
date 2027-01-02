import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { answererOf, blockPath, openBlock } from "../shared/blocked.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type AnswererChoice, type Reply } from "../shared/schema/blocks.ts";
import { teamId } from "../shared/schema/team.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  answer as answerCheck,
  ask as askWith,
  back,
  checkers,
  keyOf,
  mergeable,
} from "./final.fixture.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import { lead, type World } from "./workflows.fixture.ts";

export const question = "Two tests fail at random. Must I run them again?";

// What the Chief of Staff can say to one question, in short.
export const go: Reply = {
  ...{ answer: "answer", question: "Can the agent run the tests again?" },
  message: "Run them again.\nThen commit.",
  reason: "The rules of the project say so.",
};
export const asks: Reply = {
  ...{ answer: "ask", question: "Can the app forget the old photos?" },
  because: "loss",
  ...{ message: "Keep the old photos.", reason: "It deletes stored data." },
};

export const setAnswerer = async (
  w: Pick<World, "post" | "root">,
  by: AnswererChoice,
  sourceId = w.root,
) => {
  // What the confirmation of My team named.
  const named = sourceId === teamId ? [w.root] : undefined;
  const request = { type: "answering", sourceId, by, named };
  const { status, body } = await w.post("workflows", request);
  assert.equal(status, 200, JSON.stringify(body));
};

// Who answers in a project now.
export const answersOf = (
  { follows, workflows }: Pick<Snapshot, "follows" | "workflows">,
  sourceId: string,
) => answererOf({ answering: workflows?.answering, follows }, sourceId);

// This project does as My team, and has no bot or workflow of it.
export async function asMyTeam(w: Pick<World, "post" | "root" | "sql">) {
  const link = { sourceId: w.root, bots: [], ownWorkflow: true };
  w.sql("INSERT INTO follows VALUES (?,?)", w.root, JSON.stringify(link));
  await setAnswerer(w, "team");
}

type Asked = Pick<World, "page" | "state">;

// The agents that looked at a blocked one, in their order.
export const looks = (w: Pick<World, "state">) =>
  w.state.asked.filter((s) => s.prompt.includes(blockPath));

// One of them reads what Ducky knows, or gives its answer to one question or to several.
export const ask = (w: Asked, body?: object, key?: string) =>
  askWith(
    w,
    body && !("answers" in body || "nothingLeft" in body)
      ? { answers: [body] }
      : body,
    key ?? keyOf(looks(w).at(-1)!.prompt),
    blockPath,
  );

// The last one answers each question, and ends.
export async function answer(
  w: Asked & Pick<World, "agent" | "end">,
  ...answers: Reply[]
) {
  const value = { answers: answers.length ? answers : [go] };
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
    by?: AnswererChoice;
    // Runs before the plan.
    prepare?: (w: World) => unknown;
    settings?: Partial<Workflow>;
  } = {},
) {
  const l = await leadWorld(t, {
    ...{ openPR: true, review: undefined },
    ...settings,
  });
  if (by !== "you") await setAnswerer(l.w, by);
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
    async reply(...answers: string[]) {
      const block = (await w.run(launchId)).blocks!.at(-1)!.id;
      const texts = answers.length ? answers : ["Run them again."];
      const request = { type: "answer", id: launchId, block, answers: texts };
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

// Its pull request is open, and its final check started.
export async function sentBack(l: Planned) {
  const { w } = l;
  await l.write(1);
  await l.look();
  w.end(l.author);
  w.openPull({ requestId: l.id } as never, mergeable);
  await l.look();
  assert.equal(checkers(w).length, 1, JSON.stringify((await l.task()).state));
  return w;
}

// The author got the work back, ended without a commit, and the Chief of Staff looks.
export async function leftNothing(t: TestContext) {
  const l = await planned(t, { settings: { final: lead } });
  const w = await sentBack(l);
  await answerCheck(w, { ...back, reason: "A message is missing." });
  await l.look();
  assert.match(
    w.state.sent.findLast((s) => s.id === l.author)!.prompt,
    /A new commit is expected\./,
  );
  l.stops("It is there already.");
  w.pass(3);
  await l.look();
  assert.equal(looks(w).length, 1, JSON.stringify(await l.at()));
  return l;
}
