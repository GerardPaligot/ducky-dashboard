import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { choicePath } from "../shared/reviewer-choice.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type ReviewerChoice } from "../shared/schema/reviewer-choice.ts";
import {
  type ChangedFile,
  type ReviewRule,
  type Rule,
} from "../shared/schema/rules.ts";
import { type Run, type Workflow } from "../shared/schema/workflows.ts";
import { ask as askWith, keyOf, mergeable } from "./final.fixture.ts";
import { setPlace } from "./local.fixture.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// Bot 2 is the first reviewer of the code, which always starts. Bot 5 and Bot 6 can be left
// out.
export const [first, second, third] = [2, 5, 6].map(uuid);

export const because = "Nothing in this change is for it.";

export const files = (...paths: string[]): ChangedFile[] =>
  paths.map((path) => ({ path, status: "changed", lines: 12 }));

export const setRule = (w: Pick<World, "post" | "root">, rule: Rule) => {
  const value: Omit<ReviewRule, keyof Rule> = {
    ...{ sourceId: w.root, botId: second },
  };
  return w.post("workflows", { type: "rule", ...value, rule });
};

// A project whose Chief of Staff chooses between three reviewers.
export async function choosing(
  t: TestContext,
  settings: Partial<Workflow> = {},
  chooses: "lead" | null = "lead",
) {
  const w = await world(t, {
    ...{ ...automatic, review: [first, second, third], final: lead },
    ...settings,
  });
  await setPlace(w, { in: "github", chooses: chooses ?? undefined });
  // The turn of the Chief of Staff takes a place too.
  await w.limit({ type: "mac", running: "none" });
  return w;
}

// Until the pull request is open, just before the reviews.
export async function opened(w: World, request: ApprovedLaunch = w.approved()) {
  if (!w.state.started.some((s) => s.requestId === request.requestId))
    await w.launch(request);
  await w.observe();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, mergeable);
  return request;
}

// While it is on, nothing that Ducky starts by itself gets a place.
export async function pause(w: World, paused = true) {
  const { status } = await w.post("plans", { type: "pause", paused });
  assert.equal(status, 200);
}

// The questions about the reviewers, in their order.
export const questions = (w: Pick<World, "state">) =>
  w.state.asked.filter((s) => s.prompt.includes(choicePath));

// What the last question says, as the agent reads it.
export const factsOf = (
  w: Pick<World, "state">,
): {
  commit: string;
  files: ChangedFile[];
  reviewers: { id: string; bot: string; does: string }[];
} =>
  JSON.parse(
    questions(w)
      .at(-1)!
      .prompt.split("\n")
      .find((line) => line.startsWith('{"commit"'))!,
  );

export const askedAbout = (w: Pick<World, "state">) =>
  factsOf(w).reviewers.map((r) => r.bot);

export const reply = (
  w: Pick<World, "page" | "state">,
  body: object,
  key = keyOf(questions(w).at(-1)!.prompt),
) => askWith(w, body, key, choicePath);

// It leaves out the bots with these names, and needs the others.
export async function answers(w: World, ...left: string[]) {
  const { status, body } = await reply(w, {
    reviewers: factsOf(w).reviewers.map(({ bot, id }) =>
      left.includes(bot)
        ? { id, needed: false, reason: because }
        : { id, needed: true },
    ),
  });
  assert.equal(status, 200, JSON.stringify(body));
}

// Its turn ends.
export const rests = (w: World) =>
  w.end(w.agent(questions(w).at(-1)!.requestId));

// Until the question about the first commit.
export async function asked(w: World, request?: ApprovedLaunch) {
  const sent = request && w.state.pull ? request : await opened(w, request);
  await w.observe();
  await w.observe();
  assert.equal(questions(w).length, 1, JSON.stringify((await w.run()).state));
  return sent;
}

// The places of the reviewers that started, in the order of their start.
export const started = (w: World, { workflow }: ApprovedLaunch) =>
  w.state.started
    .map((s) => workflow!.review!.findIndex((r) => r.requestId === s.requestId))
    .filter((place) => place >= 0);

// What the task shows of each reviewer.
export const shown = async (w: World) =>
  (await w.run()).steps.flatMap(({ left, reason, review }) =>
    review ? [[review, left, reason].filter(Boolean).join(": ")] : [],
  );

// The record of the first workflow.
export function stored(w: { dbPath: string }): Run {
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const row = db.prepare("SELECT record FROM workflowRuns").get()!;
  db.close();
  return JSON.parse(String(row.record));
}

export const choicesOf = (w: { dbPath: string }): ReviewerChoice[] =>
  stored(w).choices ?? [];
