import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Block, type BlockEvent } from "../schema/blocks.ts";
import { type Bot } from "../schema/bots.ts";
import { type ShownDesign } from "../schema/designs.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun, type WorkflowRequest } from "../schema/workflows.ts";
import { type DuckyProject } from "../schema/projects.ts";
import { teamId } from "../schema/team.ts";
import { answerable, askingBlock } from "../blocked.ts";
import { answersItself } from "../workflows-deciders.ts";
import { withServices } from "../services.ts";
import { runLabel } from "../workflows-words.ts";
import {
  answererIn,
  answeredIn,
  answersOf,
  askedByDesigner,
  askedText,
  blockEventText,
  blockLabel,
  isPast,
  reachOfTeam,
} from "./blocked.ts";
import { withDesigner, withWorkflow } from "./work.ts";

const at = "2026-03-10T10:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const sent = (by: "you" | "lead" | "ducky"): BlockEvent => ({
  ...{ kind: "sent", at, by, text: "Go on.", requestId: id },
});
const over = (how: "on" | "changed"): BlockEvent => ({ kind: "over", at, how });
const block = (more: Partial<Block> = {}): Block => ({
  ...{ id, step: "code", agentId: "one", updatedAt: at, at },
  ...{ said: "Which name?", why: "It stopped.", events: [], ...more },
});
const question = "Can it delete the photos?";
const asks = block({
  answer: {
    at,
    answers: [
      {
        ...{ answer: "ask", because: "loss", question },
        ...{ message: "No.", reason: "Not said." },
      },
    ],
  },
});
const run = (more: Partial<ShownRun> = {}): ShownRun => ({
  ...{ id, projectId: "one", title: "Save space", createdAt: at, steps: [] },
  state: { kind: "waiting", step: "open", note: question, you: true },
  ...{ blocks: [asks], ...more },
});

test("each blocked moment says who answered", () => {
  const label = (...events: BlockEvent[]) =>
    blockLabel(block({ events }), false).label;
  assert.equal(label(), "The Chief of Staff is looking");
  assert.equal(blockLabel(asks, false).label, "Asks you");
  assert.equal(label(sent("lead"), over("on")), "The Chief of Staff answered");
  assert.equal(label(sent("you")), "You answered");
  assert.equal(label(over("changed")), "No answer was sent");
  assert.equal(label(sent("ducky")), "Ducky started it again");
  const checked: BlockEvent = { kind: "over", at, how: "on", check: "lead" };
  assert.equal(
    label(sent("lead"), checked),
    "The Chief of Staff asked for a new final check",
  );
  assert.match(blockEventText(checked, block()), /The agent got nothing\.$/);
});

test("a decision after the time of the owner says why the Chief of Staff took it", () => {
  const later = { until: at, passed: at };
  const why = /because you did not answer for 4 hours\.$/;
  const checked: BlockEvent = { kind: "over", at, how: "on", check: "lead" };
  for (const event of [sent("lead"), checked]) {
    assert.match(blockEventText(event, block({ later })), why);
    assert.doesNotMatch(blockEventText(event, block()), why);
    assert.doesNotMatch(
      blockEventText(event, block({ later: { until: at } })),
      why,
    );
  }
  assert.doesNotMatch(blockEventText(sent("you"), block({ later })), why);
});

test("the owner can answer while the Chief of Staff looks after 4 hours", () => {
  const later = { until: at, passed: at };
  const looked = (more: Partial<Block>, of: Partial<ShownRun> = {}) =>
    answerable(run({ blocks: [block(more)], ...of }))?.block.id;
  assert.equal(looked({ later }), id);
  // Without that time, the look is not theirs to take away.
  assert.equal(looked({}), undefined);
  assert.equal(looked({ later, events: [sent("lead")] }), undefined);
  assert.equal(looked({ later }, { dismissed: true }), undefined);
});

test("the task says that Ducky started a failed agent again, without the owner", () => {
  const again = block({ failed: true, events: [sent("ducky")] });
  const { label, tone, detail } = runLabel(
    run({ blocks: [again], state: { kind: "waiting", step: "code" } }),
  );
  assert.equal(tone, "running");
  assert.notEqual(label, "Needs you");
  assert.match(detail!, /so Ducky started it again\.$/);
  assert.match(
    blockEventText(again.events[0], again),
    /^Ducky started it again, with what was already done/,
  );
});

test("an answer that never went out does not count as one", () => {
  const unsent = (by: "you" | "lead"): BlockEvent =>
    ({
      ...{ ...sent(by), kind: "sent", unsent: true },
    }) as BlockEvent;
  const label = (events: BlockEvent[], stopped = false) =>
    blockLabel(block({ events }), stopped).label;
  assert.equal(label([unsent("lead")]), "The answer goes to the agent soon");
  assert.equal(label([unsent("lead"), over("on")]), "No answer was sent");
  assert.equal(label([unsent("you")], true), "No answer was sent");
  const waits = block({ events: [unsent("lead")] });
  assert.match(blockEventText(waits.events[0], waits), /did not send/);
  assert.equal(answersOf([waits]), 0);
});

test("an answer that the owner asked for in the conversation says so", () => {
  const event = { ...sent("you"), talk: true } as BlockEvent;
  assert.equal(
    blockEventText(event, block()),
    "You asked for this message to the agent in the conversation: “Go on.”",
  );
  assert.match(
    blockEventText({ ...event, unsent: true } as BlockEvent, block()),
    /in the conversation, and Ducky did not send it: “Go on\.”$/,
  );
});

test("a stopped workflow looks at nothing and sends nothing", () => {
  const reply = { question, reason: "Settled.", message: "Go." };
  const answer = { at, answers: [{ answer: "answer" as const, ...reply }] };
  for (const stopped of [block(), block({ answer }), asks])
    assert.equal(blockLabel(stopped, true).label, "No answer was sent");
  const answered = block({ events: [sent("lead")] });
  assert.equal(blockLabel(answered, true).label, "The Chief of Staff answered");
});

test("the page says that nothing was sent only when it is true", () => {
  const text = (...events: BlockEvent[]) =>
    blockEventText(over("changed"), block({ events }));
  assert.match(text(over("changed")), /Ducky sent nothing/);
  assert.doesNotMatch(text(sent("lead"), over("changed")), /sent nothing/);
});

test("only the answers of the Chief of Staff count on the card of a plan", () => {
  assert.equal(answersOf(), 0);
  assert.equal(
    answersOf([
      block({ events: [sent("lead")] }),
      block({ events: [sent("you")] }),
    ]),
    1,
  );
});

test("a task that asks needs the owner until the answer is on its way", () => {
  assert.deepEqual(runLabel(run()), {
    ...{ tone: "waiting", label: "Needs you", detail: question },
  });
  const request: WorkflowRequest = {
    type: "answer",
    id,
    block: id,
    answers: ["Keep them."],
  };
  const [after] = withWorkflow({ saved: [], runs: [run()] }, request).runs;
  assert.equal(runLabel(after).tone, "running");
  assert.equal(
    blockLabel(after.blocks![0], false).label,
    "Your answer goes to the agent soon",
  );
  // Another page answered a later one.
  const other = { ...request, block: id.replace(/1$/, "2") };
  const [same] = withWorkflow({ saved: [], runs: [run()] }, other).runs;
  assert.deepEqual(same, run());
});

test("a new final check of the same commit shows before the server answers", () => {
  const check = {
    ...{ requestId: id, head: "a".repeat(40), base: "main", at },
    events: [],
  };
  const known = run({
    ...{ blocks: [{ ...asks, step: "final" }], checks: [check, check] },
    ...{ state: { kind: "waiting", step: "final", you: true }, seen: true },
  });
  const after = (block: string) =>
    withWorkflow(
      { saved: [], runs: [known] },
      { type: "nothingLeft", id, block },
    ).runs[0];
  const { blocks, checks, seen, state } = after(id);
  assert.ok(state.kind === "waiting" && state.step === "final" && !state.you);
  assert.equal(seen, undefined);
  const events = [...blocks![0].events, ...checks![1].events];
  assert.deepEqual(
    events.map(({ at: _, ...event }) => event),
    [
      { kind: "over", how: "on", check: "you" },
      { kind: "again", unchanged: true },
    ],
  );
  assert.deepEqual(checks![0], check);
  // Another page answered a later one.
  assert.deepEqual(after(id.replace(/1$/, "2")), known);
});

test("the task says that the Chief of Staff looks, without the owner", () => {
  const looking = run({
    blocks: [block()],
    state: { kind: "waiting", step: "open" },
  });
  assert.deepEqual(runLabel(looking), {
    ...{ tone: "running", label: "The Chief of Staff is looking" },
    detail: undefined,
  });
});

// Two questions for the owner, and one that the Chief of Staff answered.
const three = block({
  answer: {
    at,
    answers: [
      {
        ...{ answer: "answer", question: "Which size?" },
        ...{ message: "Small.", reason: "It is enough." },
      },
      {
        ...{ answer: "ask", because: "loss", question },
        ...{ message: "No.", reason: "Not said." },
      },
      {
        ...{ answer: "ask", because: "cost", question: "Can it buy a disk?" },
        ...{ message: "Not now.", reason: "It costs money." },
      },
    ],
  },
});

test("several questions keep their answers and who gave them", () => {
  const { blocks } = withWorkflow(
    { saved: [], runs: [run({ blocks: [three] })] },
    {
      ...{ type: "answer", id, block: id },
      answers: ["Small.", "Keep them.", "Not now."],
    },
  ).runs[0];
  const [event] = blocks![0].events;
  assert.match(
    "text" in event ? event.text! : "",
    /1\. Which size\?\n\(The Chief of Staff .*\)\nSmall\./,
  );
  assert.deepEqual(
    answeredIn(blocks![0]).map(({ by, instead, text }) => [by, text, instead]),
    [
      ["lead", "Small.", undefined],
      ["you", "Keep them.", "No."],
      ["you", "Not now.", undefined],
    ],
  );
  // Until then, nobody answered those of the owner.
  assert.deepEqual(
    answeredIn(three).map((a) => a.by),
    ["lead", undefined, undefined],
  );
  assert.equal(
    blockEventText({ ...event, unsent: undefined } as BlockEvent, blocks![0]),
    "You sent these answers to the agent.",
  );
});

test("an answer of the Chief of Staff that the owner changed is the one of the owner", () => {
  const [changed] = answeredIn({
    ...three,
    events: [
      { ...sent("you"), answers: ["Large.", "No.", "Not now."] } as BlockEvent,
    ],
  });
  assert.deepEqual([changed.by, changed.instead], ["you", "Small."]);
});

test("the card names the question that is alone, and counts several", () => {
  assert.equal(askedText(askingBlock(run())!), undefined);
  assert.equal(
    askedText(askingBlock(run({ blocks: [three] }))!),
    "2 questions wait for you.",
  );
});

const design = (more: Partial<ShownDesign> = {}): ShownDesign => ({
  ...{ id, projectId: "one", taskId: "1", title: "Save space", createdAt: at },
  ...{ path: "specs/save-space.md", designer: { orchestrator: "paseo" } },
  builder: { requestId: id.replace(/1$/, "9") },
  state: { kind: "missing", asks: true, reason: question },
  blocks: [{ ...three, step: "design" }],
  ...more,
});

test("the answer to a designer has the ID of its work, and it writes again", () => {
  const asked = design();
  assert.equal(askedByDesigner(asked)?.block.id, id);
  const answers = ["Small.", "No.", "Not now."];
  const send = (work: string) =>
    withDesigner([asked], { type: "answer", id: work, block: id, answers })![0];
  assert.equal(send(asked.id), asked);
  const after = send(asked.builder.requestId);
  assert.equal(after.state.kind, "working");
  assert.equal(askedByDesigner(after), undefined);
});

test("a design that is decided asks nothing any more", () => {
  const over = design({ state: { kind: "skipped", at } });
  const [open] = over.blocks!;
  assert.equal(askedByDesigner(over), undefined);
  assert(isPast(open, { design: over, run: run() }));
  assert.equal(blockLabel(open, true).label, "No answer was sent");
  assert(!isPast(open, { design: design() }));
});

const project = (name: string): DuckyProject =>
  withServices({
    ...{ id: name, name, sourceId: "/" + name, repository: "example/" + name },
    ...{ workspaceId: "main", workspaceName: "Main" },
    tasks: { tracker: "github" },
  });
const chief = (name: string): Bot => ({
  ...{ id: "chief-" + name, sourceId: "/" + name, name: "Boss" },
  ...{ picture: "dog", kind: "chief", instructions: "", comments: false },
  settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
});
const names = ["follows", "off", "bare", "chose"];
// Its projects never change with the first team.
const other = `team-${crypto.randomUUID()}` as const;
const several: Snapshot = {
  ...{ agents: [], errors: {}, prs: [], tasks: [] },
  projects: [...names, "other", "alone"].map(project),
  sources: names.map((name) => ({
    ...{ id: "/" + name, name, orchestrators: [], workspaceCount: 0 },
    ...{ workspaces: [] },
  })),
  bots: ["follows", "off", "chose", "other", "alone"].map(chief),
  workflows: {
    runs: [],
    saved: [...names, "other", "alone"].map((name) => ({
      ...{ sourceId: "/" + name, on: name !== "off", openPR: true },
    })),
    answering: [{ sourceId: "/chose", by: "you" }],
  },
  follows: [
    ...names.map((name) => ({
      ...{ sourceId: "/" + name, team: teamId, bots: [] },
    })),
    { sourceId: "/other", team: other, bots: [] },
  ],
};

test("a choice of a team reaches only its projects that have none and can use it", () => {
  assert.deepEqual(reachOfTeam(several, teamId, "lead"), {
    ids: ["/follows"],
    ...{ changed: ["follows"], missing: ["bare"], off: ["off"] },
    own: ["chose"],
  });
  const { workflows } = several;
  assert.deepEqual(reachOfTeam(several, teamId, "later").ids, ["/follows"]);
  const by = (choice: "you" | "later" | "lead") => ({
    ...several,
    workflows: withWorkflow(workflows, {
      ...{ type: "answering", sourceId: teamId, by: choice },
    }),
  });
  assert.deepEqual(
    [...names, "other", "alone"].map(
      (name) => answererIn(by("lead"), "/" + name).by,
    ),
    ["lead", "you", "you", "you", "you", "you"],
  );
  for (const choice of ["lead", "later"] as const) {
    assert.equal(answererIn(by(choice), "/follows").by, choice);
    assert.deepEqual(answererIn(by(choice), "/bare"), {
      ...{ by: "you", missing: true },
    });
    assert.deepEqual(answererIn(by(choice), "/off"), {
      ...{ by: "you", off: true },
    });
  }
  // Only the Chief of Staff without the owner first answers by itself.
  const alone = (choice: "you" | "later" | "lead") =>
    answersItself("/follows", by(choice));
  assert.deepEqual(
    [alone("you"), alone("later"), alone("lead")],
    [false, false, true],
  );
  assert.equal(answererIn(by("you"), "/follows").by, "you");
});

test("Same as the team takes the choice of a project away", () => {
  const next = (sourceId: string) =>
    withWorkflow(
      several.workflows,
      { type: "answering", sourceId, by: "team" },
      several.follows,
    ).answering;
  assert.deepEqual(next("/chose"), []);
  // An older version must not give it the choice of the first team.
  assert.deepEqual(next("/other")?.at(-1), {
    ...{ sourceId: "/other", by: "you", first: true },
  });
});
