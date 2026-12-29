import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownTalk } from "../../shared/schema/talks.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { withServices } from "../../shared/services.ts";
import { agentsLine } from "./stage-line-agents.ts";
import { subjectOf } from "./stage-subject.ts";
import { chiefAtWork, conversationOf } from "./talks.ts";
import { busyTasks } from "./work.ts";

// The row of the conversation with the Chief of Staff among the agents of a task.

const sourceId = "/projects/one";
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (minute: number) => `2026-03-10T10:0${minute}:00.000Z`;
const [work, talkId, chiefId, mateId] = [1, 2, 8, 9].map(uuid);

const task: Task = { id: "42", title: "Task 42", url: "" };
const project = withServices({
  ...{ id: "one", name: "One", repository: "example/one", sourceId },
  ...{ workspaceId: "main", workspaceName: "Main" },
  tasks: { tracker: "github" },
});
const chief: Bot = {
  ...{ id: chiefId, sourceId, name: "Boss", picture: "duck", kind: "chief" },
  ...{ instructions: "", comments: false },
  settings: { orchestrator: "paseo", account: "one", provider: "codex" },
};
const mate: Bot = { ...chief, id: mateId, name: "Deputy" };

const agent: Agent = {
  ...{ orchestrator: "paseo", canStop: true, canOpen: false, id: "writer" },
  ...{ title: "Writer", provider: "codex", updatedAt: at(1), taskId: task.id },
  ...{ status: "running", progress: { kind: "working" } },
};
const talker: Agent = {
  ...{ ...agent, id: "talker", title: "Boss", taskId: undefined },
  ...{ status: "idle", progress: { kind: "chat" }, chat: "one", talk: work },
};

const launch = (n: number, more: Partial<Assignment> = {}): Assignment => ({
  ...{ requestId: uuid(n), projectId: "one", taskId: task.id, profile: "auto" },
  ...{ orchestrator: "paseo", provider: "codex", status: "started" },
  createdAt: at(1),
  ...more,
});
const code = launch(1, { agentId: "writer" });
const opening = launch(2, {
  ...{ agentId: "talker", profile: "task-lead", botId: chiefId },
});
// A message to the agent of the conversation.
const ask = (n: number, profile: Assignment["profile"]) =>
  launch(n, {
    ...{ agentId: "talker", existingAgentId: "talker", profile },
    botId: chiefId,
  });

const talk = (
  state: ShownTalk["state"],
  more: Partial<ShownTalk> = {},
): ShownTalk => ({
  ...{ id: talkId, work, projectId: "one", taskId: task.id, at: at(2) },
  ...{ orchestrator: "paseo", agentId: "talker", state, actions: [] },
  ...more,
});
const run = (more: Partial<ShownRun> = {}): ShownRun => ({
  ...{ id: work, projectId: "one", taskId: task.id, title: "Task" },
  ...{ createdAt: at(1), steps: [], state: { kind: "waiting", step: "code" } },
  ...more,
});

function about(more: Partial<Snapshot> = {}, completed = false) {
  const shown = { ...task, completed };
  const view: Snapshot = {
    ...{ agents: [agent, talker], tasks: [shown], prs: [], issues: [] },
    ...{ errors: {}, bots: [chief, mate], projects: [project] },
    assignments: [code, opening],
    ...more,
  };
  return subjectOf(
    { task: shown },
    { view, overview: view, project, pulls: [], busy: busyTasks(view) },
  );
}

const row = (...of: Parameters<typeof about>) => conversationOf(about(...of));
const line = (...of: Parameters<typeof about>) => agentsLine(about(...of));

const inState = (
  state: ShownTalk["state"],
  more: Partial<Snapshot> = {},
  completed = false,
) => row({ talks: [talk(state)], ...more }, completed)!;

test("the row says what the conversation does now", () => {
  const said = (state: ShownTalk["state"]) => {
    const { label, note, tone } = inState(state).words;
    return [label, tone, note];
  };
  assert.deepEqual(said({ kind: "open" }), [
    "Waits for a message",
    ...[undefined, undefined],
  ]);
  assert.deepEqual(said({ kind: "working", for: "ducky" }), [
    "Works for Ducky",
    ...["running", undefined],
  ]);
  assert.deepEqual(said({ kind: "working", for: "you" }), [
    "Talks with you",
    ...["running", undefined],
  ]);
  assert.deepEqual(said({ kind: "working", for: "permission" }), [
    "Waits for a permission",
    ...["waiting", "Answer it in Paseo."],
  ]);
  assert.deepEqual(said({ kind: "waiting" }), [
    "Did not start yet",
    ...[undefined, "Ducky starts it as soon as it can."],
  ]);
  assert.deepEqual(said({ kind: "starting" }), [
    "Starts",
    ...[undefined, "Paseo does not list it yet."],
  ]);
  assert.deepEqual(said({ kind: "failed", reason: "Choose an account." }), [
    "Did not start",
    ...["failed", "Choose an account."],
  ]);
  assert.deepEqual(said({ kind: "gone" }), [
    "Is gone",
    ...["failed", "It is no longer in Paseo."],
  ]);
  assert.deepEqual(said({ kind: "over" }), [
    "Task is over",
    ...[undefined, "You can read it until its worktree is removed."],
  ]);
});

test("the row has the bot, the tool and the agent to open", () => {
  const { agent, bot, tool } = inState({ kind: "open" });
  assert.deepEqual([bot?.name, tool, agent?.id], ["Boss", "paseo", "talker"]);
});

test("only a conversation that failed or is gone can get another one", () => {
  const again = { work, replaces: talkId };
  assert.deepEqual(inState({ kind: "failed", reason: "No." }).start, again);
  assert.deepEqual(inState({ kind: "gone" }).start, again);
  const others: ShownTalk["state"][] = [
    ...[{ kind: "open" } as const, { kind: "waiting" } as const],
    ...[{ kind: "starting" } as const, { kind: "over" } as const],
    { kind: "working", for: "ducky" },
    { kind: "unchecked", reason: "No." },
  ];
  for (const state of others)
    assert.equal(inState(state).start, undefined, state.kind);
});

test("a tool that does not answer does not make the conversation gone", () => {
  const reason = "Paseo did not answer.";
  const { start, words } = inState(
    { kind: "unchecked", reason },
    { agents: [], errors: { paseo: reason } },
  );
  assert.deepEqual(words, {
    ...{ label: "Not known", tone: "waiting" },
    note: "Ducky cannot check it now. Paseo did not answer.",
  });
  assert.equal(start, undefined);
});

test("a task without a conversation says if it can have one", () => {
  const can = row()!;
  assert.deepEqual(
    [can.words.label, can.bot?.name, can.tool, can.talk, can.asked],
    ["No conversation yet", "Boss", "paseo", undefined, undefined],
  );
  assert.deepEqual(can.start, { work, replaces: undefined });
  // Nobody worked on it, nobody could answer, or it is over.
  assert.equal(row({ agents: [], assignments: [] }), undefined);
  assert.equal(row({ bots: [] }), undefined);
  assert.equal(row({}, true), undefined);
});

test("the row counts what Ducky asked there, by kind", () => {
  const asked = (...asks: Assignment[]) =>
    inState({ kind: "open" }, { assignments: [code, opening, ...asks] }).asked;
  assert.equal(
    asked(
      ...[ask(3, "final-checker"), ask(4, "design-checker")],
      ask(5, "final-checker"),
    ),
    "1 design · 2 final checks",
  );
  assert.equal(
    asked(
      ...[ask(3, "block-checker"), ask(4, "block-checker")],
      ask(5, "result-checker"),
    ),
    "2 blocked agents · 1 result",
  );
  // One that did not reach it is no request.
  const failed = { ...ask(3, "final-checker"), status: "failed" as const };
  assert.equal(asked(failed), "Read the task");
});

test("a first turn that is not over did not read the task yet", () => {
  const asked = (state: ShownTalk["state"], ended?: boolean) =>
    inState(state, { assignments: [code, { ...opening, ended }] }).asked;
  const permission = { kind: "working", for: "permission" } as const;
  assert.equal(asked(permission), "Reads the task");
  assert.equal(asked(permission, true), "Read the task");
});

test("a turn that failed says so, and not that the task was read", () => {
  const failed = { ...talker, status: "failed" as const };
  const found = inState({ kind: "open" }, { agents: [agent, failed] });
  assert.deepEqual(
    [found.words.label, found.words.tone, found.asked],
    ["Last turn failed", "failed", undefined],
  );
  const over = inState({ kind: "over" }, { agents: [agent, failed] });
  assert.deepEqual([over.words.label, over.asked], ["Task is over", undefined]);
});

const design = (
  state: ShownDesign["state"],
  more: Partial<ShownDesign> = {},
): ShownDesign => ({
  ...{ id: uuid(5), projectId: "one", taskId: task.id, title: "Task", state },
  ...{ path: "specs/task-42.md", createdAt: at(1) },
  designer: { orchestrator: "paseo" },
  builder: { requestId: work },
  ...more,
});
// Its only agent is the one that writes the design.
const drawing = launch(5, { agentId: "writer", profile: "architect" });

test("while a task is at its design, its conversation can start again", () => {
  const at1 = (
    state: ShownTalk["state"] | undefined,
    of: ShownDesign,
    more: Partial<Snapshot> = {},
  ) =>
    row({
      ...{ talks: state && [talk(state, { agentId: undefined })] },
      ...{ assignments: [drawing], designs: [of], ...more },
    });
  const open = design({ kind: "working" });
  const again = { work, replaces: talkId };
  assert.deepEqual(at1({ kind: "failed", reason: "No." }, open)?.start, again);
  assert.deepEqual(at1({ kind: "gone" }, open)?.start, again);
  assert.deepEqual(at1(undefined, open)?.start, {
    ...{ work, replaces: undefined },
  });
  // The owner approved another teammate, also where the project has none now.
  const chosen = design(
    { kind: "working" },
    { chief: { botId: mateId, orchestrator: "orca" } },
  );
  const { bot, tool } = at1(undefined, chosen)!;
  assert.deepEqual([bot?.name, tool], ["Deputy", "orca"]);
  assert.ok(at1(undefined, chosen, { bots: [] })?.start);
  // Its builder waits to start.
  const approved = design({ kind: "approved", at: at(2) });
  assert.ok(at1({ kind: "gone" }, approved)?.start);
  const stopped = design({ kind: "stopped", at: at(2) });
  assert.equal(at1({ kind: "gone" }, stopped)?.start, undefined);
  assert.equal(at1(undefined, stopped), undefined);
});

test("a task in no list goes on while its design has no builder", () => {
  const about = (assignments: Assignment[]) => {
    const drawn = design({ kind: "approved", at: at(2) });
    const view: Snapshot = {
      ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
      ...{ bots: [chief], projects: [project], assignments, designs: [drawn] },
    };
    return conversationOf(
      subjectOf(
        { design: drawn },
        { view, overview: view, project, pulls: [], busy: new Set() },
      ),
    );
  };
  assert.equal(about([drawing])?.start?.work, work);
  // Without a workflow, nobody knows if the task is completed since.
  assert.equal(about([drawing, { ...code, createdAt: at(3) }]), undefined);
});

test("the last work on the task is the one to talk about", () => {
  const started = (minute: number) => ({
    ...launch(7, { agentId: "writer" }),
    createdAt: at(minute),
  });
  const about = (minute: number) =>
    row({
      assignments: [drawing, started(minute)],
      designs: [design({ kind: "working" }, { createdAt: at(3) })],
    })?.start?.work;
  assert.equal(about(5), uuid(7));
  assert.equal(about(2), work);
});

test("the row names the tool that was approved, not the one of now", () => {
  const { bot, tool } = row({
    workflows: {
      saved: [],
      runs: [run({ chief: { botId: chiefId, orchestrator: "orca" } })],
    },
  })!;
  assert.deepEqual([bot?.name, tool], ["Boss", "orca"]);
});

test("work without a task has its row too", () => {
  const { taskId: _, ...repair } = run();
  const { taskId: __, ...own } = talk({ kind: "gone" });
  const rowOf = (more: Partial<ShownRun>, talks: ShownTalk[]) => {
    const about = { ...repair, ...more };
    const view: Snapshot = {
      ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
      ...{ bots: [chief], projects: [project], talks },
      ...{ assignments: [], workflows: { saved: [], runs: [about] } },
    };
    return conversationOf(
      subjectOf(
        { run: about },
        { view, overview: view, project, pulls: [], busy: new Set() },
      ),
    );
  };
  assert.deepEqual(rowOf({}, [own])?.start, { work, replaces: talkId });
  assert.equal(rowOf({}, [])?.words.label, "No conversation yet");
  assert.equal(rowOf({ dismissed: true }, [own])?.start, undefined);
});

test("before the first request, the row says that it read the task", () => {
  const asked = (state: ShownTalk["state"]) => inState(state).asked;
  assert.equal(asked({ kind: "working", for: "ducky" }), "Reads the task");
  assert.equal(asked({ kind: "open" }), "Read the task");
  assert.equal(asked({ kind: "working", for: "you" }), "Read the task");
  assert.equal(asked({ kind: "starting" }), undefined);
  assert.equal(asked({ kind: "gone" }), undefined);
});

test("another conversation takes the place of the earlier one in one row", () => {
  const after = "The earlier conversation is no longer in Paseo.";
  const next = talk(
    { kind: "open" },
    { ...{ id: uuid(6), agentId: "next", at: at(5) }, after },
  );
  const more = {
    agents: [agent, { ...talker, id: "next" }],
    // Newest first or last, the last one counts.
    talks: [talk({ kind: "gone" }), next],
    assignments: [
      ...[code, opening, ask(3, "design-checker"), ask(4, "final-checker")],
      launch(6, { agentId: "next", profile: "task-lead", botId: chiefId }),
      { ...ask(7, "final-checker"), agentId: "next", existingAgentId: "next" },
    ],
  };
  const found = row(more)!;
  assert.deepEqual(
    [found.talk?.after, found.agent?.id, found.asked],
    [after, "next", "1 final check"],
  );
  const { agents, missing } = about(more);
  assert.deepEqual([agents.map((a) => a.id), missing], [["writer"], []]);
});

test("a task that is over keeps the row, and starts nothing", () => {
  const over = inState({ kind: "over" }, {}, true);
  assert.deepEqual(
    [over.words.label, over.agent?.id, over.start],
    ["Task is over", "talker", undefined],
  );
  assert.equal(inState({ kind: "gone" }, {}, true).start, undefined);
});

test("another agent that began the task again can have its own conversation", () => {
  const again = { ...launch(7), agentId: "writer", createdAt: at(5) };
  const found = inState(
    { kind: "over" },
    { assignments: [code, opening, again] },
  );
  assert.deepEqual(
    [found.talk, found.agent, found.words.label],
    [undefined, undefined, "No conversation yet"],
  );
  assert.deepEqual(found.start, { work: uuid(7), replaces: undefined });
});

test("a message that nobody confirmed is no other agent", () => {
  const sent: Assignment = {
    ...ask(3, "final-checker"),
    ...{ agentId: undefined, status: "uncertain" },
  };
  const more = {
    talks: [talk({ kind: "open" })],
    assignments: [code, opening, sent],
  };
  assert.deepEqual(about(more).missing, []);
  assert.equal(row(more)?.asked, "Read the task");
  assert.deepEqual(line(more), { result: "Working", tone: "running" });
});

test("a final check from before the conversations stays an agent", () => {
  const checker: Agent = {
    ...{ ...agent, id: "checker", status: "done" },
    progress: { kind: "finished" },
  };
  const check = launch(3, { agentId: "checker", profile: "final-checker" });
  const more = {
    ...{ agents: [agent, talker, checker], talks: [talk({ kind: "open" })] },
    assignments: [code, opening, check],
  };
  assert.deepEqual(
    about(more).agents.map((a) => a.id),
    ["writer", "checker"],
  );
  assert.equal(row(more)?.asked, "Read the task");
  assert.equal(line(more)?.result, "Working · Finished");
});

test("the row names nobody else once its bot was deleted", () => {
  const { bot, tool } = inState({ kind: "open" }, { bots: [mate] });
  assert.deepEqual([bot, tool], [undefined, "paseo"]);
});

test("a start without an agent names the one who would have come", () => {
  const failed = talk(
    { kind: "failed", reason: "No." },
    { agentId: undefined },
  );
  const named = (more: Partial<ShownRun> = {}) =>
    row({
      ...{ talks: [failed], assignments: [code] },
      workflows: { saved: [], runs: [run(more)] },
    })?.bot?.name;
  assert.equal(named(), "Boss");
  assert.equal(
    named({ chief: { botId: mateId, orchestrator: "paseo" } }),
    "Deputy",
  );
  // The launch that failed says it too.
  const launched = { ...opening, agentId: undefined, botId: mateId };
  assert.equal(
    row({
      talks: [failed],
      assignments: [code, { ...launched, status: "failed" }],
    })?.bot?.name,
    "Deputy",
  );
});

test("the closed line names the Chief of Staff only when it works", () => {
  const said = (state: ShownTalk["state"], more: Partial<Snapshot> = {}) => {
    const { result, tone } = line({ talks: [talk(state)], ...more })!;
    return [result, tone];
  };
  assert.deepEqual(said({ kind: "open" }), ["Working", "running"]);
  assert.deepEqual(said({ kind: "gone" }), ["Working", "running"]);
  assert.deepEqual(said({ kind: "working", for: "ducky" }), [
    "Chief of Staff: works for Ducky · Working",
    "running",
  ]);
  assert.deepEqual(said({ kind: "working", for: "you" }), [
    "Chief of Staff: talks with you · Working",
    "running",
  ]);
  assert.deepEqual(said({ kind: "working", for: "permission" }), [
    "Chief of Staff: waits for a permission · Working",
    "waiting",
  ]);
  // Its other agents are gone.
  const alone = { agents: [talker], assignments: [opening] };
  assert.deepEqual(said({ kind: "open" }, alone), [
    "Chief of Staff: waits for a message",
    undefined,
  ]);
  assert.deepEqual(said({ kind: "failed", reason: "No." }, alone), [
    "Chief of Staff: did not start",
    "failed",
  ]);
  assert.equal(line({ agents: [], assignments: [] }), undefined);
});

test("the Chief of Staff is among the agents of a row only while it works or asks", () => {
  const chiefOf = (state: ShownTalk["state"], more: Partial<Snapshot> = {}) => {
    const { overview } = about({ talks: [talk(state)], ...more });
    return chiefAtWork(task.id, overview);
  };
  const works = chiefOf({ kind: "working", for: "ducky" });
  assert.equal(works?.bot?.name, "Boss");
  assert.equal(works?.agent?.id, "talker");
  assert.equal(works?.words.tone, "running");
  assert.equal(chiefOf({ kind: "open" }), undefined);
  const passedOn: Block = {
    ...{ id: uuid(5), step: "code", agentId: "writer", updatedAt: at(1) },
    ...{ at: at(1), said: "", why: "", events: [] },
    answer: {
      at: at(1),
      answers: [
        {
          ...{ answer: "ask", because: "loss", question: "Delete it?" },
          ...{ message: "", reason: "" },
        },
      ],
    },
  };
  const question = run({
    state: { kind: "waiting", step: "code", you: true },
    blocks: [passedOn],
  });
  const asking = {
    workflows: { runs: [question] } as unknown as Snapshot["workflows"],
  };
  assert.deepEqual(chiefOf({ kind: "open" }, asking)?.words, {
    label: "Asks you",
    tone: "waiting",
  });
  assert.equal(
    chiefOf({ kind: "over" } as ShownTalk["state"], asking),
    undefined,
  );
  assert.equal(chiefAtWork("another", about(asking).overview), undefined);

  const asksIn = (more: Partial<Snapshot>) =>
    chiefOf({ kind: "open" }, more)?.words.label;
  // The question of a designer that it passed on. One that it did not read is not its own.
  const designs = (blocks: Block[]) => [
    {
      ...{
        id: work,
        taskId: task.id,
        projectId: "one",
        createdAt: at(1),
        blocks,
      },
      ...{ builder: { requestId: uuid(3) }, designer: { agentId: "writer" } },
      state: { kind: "missing", reason: "", asks: true },
    } as unknown as ShownDesign,
  ];
  assert.equal(asksIn({ designs: designs([passedOn]) }), "Asks you");
  const unread = { ...passedOn, answer: undefined };
  assert.equal(asksIn({ designs: designs([unread]) }), undefined);
  // Its check of a result. A question of Ducky or of the agent is not its own.
  const ended = (event: object) => [
    {
      ...{ id: work, projectId: "one", taskId: task.id, title: "Task" },
      ...{ createdAt: at(1), events: [{ at: at(2), ...event }] },
    } as ShownCompletion,
  ];
  const judged = { kind: "judged", answer: "ask", reason: "Not said." };
  const asked = { ...judged, question: "May it cost money?" };
  assert.equal(asksIn({ completions: ended(asked) }), "Asks you");
  for (const event of [
    { kind: "asked", reason: "The repository is public." },
    { kind: "question", question: "Which one?", recommend: "The first." },
    { ...judged, answer: "keep" },
  ])
    assert.equal(asksIn({ completions: ended(event) }), undefined);
});
