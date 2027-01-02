import "../testing/setup.ts";
import { test } from "node:test";
import { earlier } from "../server/storage/harnesses.ts";
import { setHarnesses } from "./harness.ts";
import { teamId } from "./schema/team.ts";
import { useWorkbench } from "./harness.fixture.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { asCurl } from "../before/prompts.ts";
import {
  cannotWork,
  countWords,
  defaultFormat,
  designLabel,
  fileBlank,
  fillFile,
  hasSteps,
  isOpen,
  needsReview,
  partsOf,
  speaksFor,
  whyStuck,
  withSteps,
} from "./designs.ts";
import { launchPrompt } from "./launch.ts";
import { withoutSkill } from "./launch-methods.ts";
import { asBefore, beforeHelpers, beforeSharing } from "./project-first.ts";
import { messages } from "./prompts.fixture.ts";
import { type DesignState, type ShownDesign } from "./schema/designs.ts";
import {
  instructionLimit,
  type LaunchRequest,
  promptLimit,
} from "./schema/launch.ts";
import { withServices } from "./services.ts";

useWorkbench();

const projectId = "11111111-1111-4111-8111-111111111111";
const at = "2026-01-02T10:00:00.000Z";
const version = "a".repeat(64);

const states: DesignState[] = [
  { kind: "working" },
  { kind: "working", unread: true },
  { kind: "review", version, words: 12 },
  { kind: "missing", reason: "The file is empty." },
  { kind: "approved", at },
  { kind: "skipped", at },
  { kind: "stopped", at },
];

const prompt = (more: Partial<LaunchRequest>, taskId = "example/app#1") =>
  launchPrompt(
    {
      ...{ requestId: projectId, projectId, taskId, orchestrator: "paseo" },
      ...{ profile: "auto", provider: "codex", instructions: "" },
      ...more,
    },
    {
      ...{ agents: [], tasks: [], prs: [], errors: {} },
      projects: [
        withServices({
          ...{ id: projectId, name: "App", repository: "example/app" },
          ...{ sourceId: "/app", workspaceId: "/app", workspaceName: "Main" },
          tasks: { tracker: "github" },
        }),
      ],
    },
  );

const write = (instructions = "") =>
  prompt({
    ...{ profile: "architect", instructions },
    design: { kind: "write", format: defaultFormat },
    bot: { id: projectId, instructions: "Speak plainly." },
  });

test("A designer writes only its file, in the format of its bot", () => {
  const text = write();
  assert.match(
    text,
    /^\$workbench:plan Write a short tech design\. Do not build it\./,
  );
  assert.ok(text.includes(defaultFormat));
  for (const rule of [
    /Read GitHub issue https:\/\/github\.com\/example\/app\/issues\/1 with gh\./,
    /isolated worktree starts at origin\/HEAD/,
    /Change no other file, also no \.gitignore, and commit nothing/,
    /If it exists before you start, stop/,
    /Do not publish, push/,
  ])
    assert.match(text, rule);
  // It opens no pull request.
  assert.doesNotMatch(text, /Fixes #1|pull request|undefined/);
  assert.match(
    prompt({ design: { kind: "write", format: "One line." } }),
    /One line\./,
  );
});

test("A direction replaces the comparison of two approaches, and comes last", () => {
  assert.match(write(), /Compare two approaches and recommend one/);
  assert.doesNotMatch(write(), /direction/);
  const text = write("Keep the list.");
  assert.doesNotMatch(text, /Compare two approaches/);
  assert.match(text, /serious problem in it, say so in the design/);
  assert.match(
    text,
    /Speak plainly\.\nThe direction of the owner:\nKeep the list\.$/,
  );
});

test("A builder follows the design in the same worktree, and never names the file outside", () => {
  const text = prompt({ design: { kind: "follow" } });
  for (const rule of [
    /git fetch origin.*git merge --ff-only --no-overwrite-ignore origin\/HEAD/,
    /Then read the tech design in `<file of the design>`\. It is approved, so follow it, and check the result/,
    /Do not compare approaches again\./,
    /Name each one in the pull request/,
    /If the design cannot work, .* begins with "The design cannot work:"/,
    /Never name or link this file in the pull request/,
    /Fixes #1/,
  ])
    assert.match(text, rule);
  assert.doesNotMatch(text, /worktree starts at|shared with other agents/);
});

test("A builder starts with its skill, and its design comes first", () => {
  const design = { kind: "follow" } as const;
  for (const [provider, start] of [
    ["claude", "/workbench:build Build the approved design"],
    ["codex", "$workbench:build Build the approved design"],
  ] as const)
    for (const profile of ["auto", "perf-improver"] as const) {
      const text = prompt({ design, profile, provider });
      assert.ok(text.startsWith(start), text);
      assert.match(
        text,
        /approved design comes before the skill .* Leave out its steps that look for a design or compare several\. Its steps to check the work stay, and so do those to open the pull request/,
      );
    }
  // The other uses have no skill, so nothing speaks of one.
  assert.doesNotMatch(
    asBefore(prompt({ design, profile: "custom" })),
    /workbench|skill/,
  );
  assert.doesNotMatch(
    prompt({ design: { kind: "without" } }),
    /comes before the skill/,
  );
});

test("The project or the harness decides who writes the code of a design", () => {
  const rules = [
    /The order of two steps counts only when one needs the other\./,
    /The design can have a section "Where to look"\. It points to the code/,
    /responsible for the whole work, .* the findings of the review go to you\./,
    /Give the rules of Ducky in this message to each helper that you start\. A helper never pushes, merges or posts\./,
  ];
  // What Ducky said about it before.
  const gone =
    /no code to another agent|all the code yourself|Do yourself what|give the code to another agent|only to search and read|steps in their order|read more only when|rules of this message come before/;
  const own =
    /Parts that do not depend on each other can go to helper agents, .* you check the whole result yourself\./;
  const reading =
    /the code that you will change, with its callers and its tests/;
  for (const skill of [true, false]) {
    if (!skill) setHarnesses(() => ({}));
    const text = prompt({ design: { kind: "follow" } });
    for (const rule of rules) assert.match(text, rule);
    const without = prompt({ design: { kind: "without" } });
    assert.doesNotMatch(without, /Where to look|findings of the review/);
    for (const each of [text, without]) {
      assert.doesNotMatch(each, gone);
      // Only Ducky's own instructions say how to work.
      assert.equal(own.test(each), !skill);
      assert.equal(reading.test(each), !skill);
    }
  }
  useWorkbench();
});

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

test("A prompt that was approved when helpers only read is made again", () => {
  // From the last release where Ducky decided who writes the code.
  const known = {
    workbench: {
      "auto, follow": "1dc81d016148572a",
      "perf-improver, follow": "f830cdbd679c673c",
    },
    ducky: {
      "auto, follow": "d46c4d904a2c8611",
      "auto, task": "d00e3d758652b0a3",
    },
  };
  for (const [harness, prompts] of Object.entries(known)) {
    if (harness === "ducky") setHarnesses(() => ({}));
    const now = messages();
    for (const [name, text] of Object.entries(prompts))
      assert.equal(digest(asCurl(beforeSharing(now.get(name)!))), text, name);
  }
  useWorkbench();
});

test("Without its helpers, the prompt of a builder is the one from before them", () => {
  const now = messages();
  // From the last release where a builder started no other agent.
  for (const [name, known] of [
    ["auto, follow", "6a900a78a9d5f5b1"],
    ["perf-improver, follow", "b386866db71591d0"],
  ])
    assert.equal(digest(asCurl(beforeHelpers(now.get(name)!))), known, name);
});

test("Without the skill, the prompt of a builder is the one from before it", () => {
  const harnesses = [{ place: teamId, harness: earlier }];
  setHarnesses(() => ({ harnesses }));
  const now = messages();
  // From the last release where a design took the place of the skill.
  for (const [name, known] of [
    ["auto, follow", "a2d30c8a118d4203"],
    ["perf-improver, follow", "3cee22b3356ac923"],
  ])
    assert.equal(
      digest(asCurl(withoutSkill(asBefore(now.get(name)!)))),
      known,
      name,
    );
  useWorkbench();
});

test("The longest instructions of a builder fit in its prompt with a design", () => {
  for (const profile of ["auto", "perf-improver"] as const) {
    const { length } = prompt({
      ...{ design: { kind: "follow" }, profile },
      bot: {
        id: projectId,
        instructions: "x".repeat(instructionLimit.project),
      },
    });
    assert.ok(length < promptLimit.project, `${profile}: ${length}`);
  }
});

test("Without a design, the builder works from the task and hears of no file", () => {
  const text = prompt({ design: { kind: "without" } });
  assert.match(text, /ended without a design, so work from the task/);
  assert.match(text, /git merge --ff-only/);
  assert.ok(!text.includes(fileBlank));
  assert.doesNotMatch(text, /link this file/);
});

test("Ducky fills in every place of the file, whatever its name", () => {
  const text = `Read ${fileBlank}. Then keep ${fileBlank}.`;
  assert.equal(
    fillFile(text, "specs/a.md"),
    "Read specs/a.md. Then keep specs/a.md.",
  );
});

test("A design has a part for who approves it, and one for who builds it", () => {
  const text =
    "# Plan\n\nKeep it small.\n\n# Steps for the builder\n\n1. Go.\n";
  assert.deepEqual(partsOf(text), {
    first: "# Plan\n\nKeep it small.",
    build: "# Steps for the builder\n\n1. Go.\n",
  });
  // A sentence about the steps begins no part.
  const one = "Read the steps for the builder.\n# Steps for the builders\n";
  assert.deepEqual(partsOf(one), { first: one });
  assert.equal(countWords(text), 5);
});

test("The steps for the builder begin with where to look", () => {
  const { first, build } = partsOf(defaultFormat);
  assert.doesNotMatch(first, /Where to look/);
  assert.match(build!, /^# Steps for the builder\n[^#]*\n## Where to look\n/);
  assert.match(build!, /^## Where to look\n[^#]+\n## Files\n/m);
});

test("The steps for the builder name what is independent, without an order", () => {
  const steps = partsOf(defaultFormat).build!.match(
    /^## Steps\n([^#]+)\n## Tests\n/m,
  )![1];
  const text = steps.replaceAll("\n", " ");
  assert.match(text, /needs another one, say which/);
  assert.match(text, /do not depend on each other, list them, with the files/);
  assert.match(text, /information for the builder, and not an order/);
  assert.match(text, /Never cut the task only to have parts/);
  assert.doesNotMatch(text, /In order/);
});

test("A format of the owner stays as it is, and can get the steps for the builder", () => {
  assert(hasSteps(defaultFormat));
  const own = "Write one page.";
  assert(!hasSteps(own));
  const more = withSteps(own);
  assert(more.startsWith(own + "\n\n# Steps for the builder\n"));
  assert(hasSteps(more));
  assert.equal(withSteps(more), more);
  assert.equal(withSteps(defaultFormat), defaultFormat);
});

test("Only a line of the builder says that its design cannot work", () => {
  const { length } = cannotWork;
  assert(length > 0);
  assert.equal(
    whyStuck("I read it.\n\n**" + cannotWork + "** No table."),
    "No table.",
  );
  assert.equal(whyStuck("I read it."), undefined);
  assert.equal(whyStuck(`I would write “${cannotWork}” then.`), undefined);
  assert.equal(whyStuck(cannotWork), undefined);
});

test("Words are counted as an editor does", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("  # Plan\n\nKeep  it\tsmall.\n"), 5);
});

test("A design is open until the owner decides, and asks for them once the designer ended", () => {
  const kinds = (matches: (d: { state: DesignState }) => boolean) =>
    states.filter((state) => matches({ state })).map((s) => s.kind);
  assert.deepEqual(kinds(isOpen), ["working", "working", "review", "missing"]);
  assert.deepEqual(kinds(needsReview), ["review", "missing"]);
});

test("A design speaks for its designer, except for a question and for later work", () => {
  const shown = (state: DesignState): ShownDesign => ({
    ...{ id: projectId, projectId, taskId: "1", title: "Task" },
    ...{ path: "specs/task.md", createdAt: at, state },
    designer: { agentId: "a", orchestrator: "paseo" },
    builder: { requestId: projectId },
  });
  const speaks = (
    state: DesignState,
    more: Partial<Parameters<typeof speaksFor>[0]> = {},
  ) =>
    speaksFor({ id: "a", status: "done", updatedAt: at, ...more }, [
      shown(state),
    ]);
  const later = { updatedAt: "2026-01-02T10:00:01.000Z" };
  for (const state of states) {
    assert.ok(speaks(state), state.kind);
    assert.ok(!speaks(state, { status: "waiting" }), state.kind);
    assert.ok(!speaks(state, { id: "b" }), state.kind);
    assert.equal(speaks(state, later), !("at" in state), state.kind);
  }
  assert.ok(!speaksFor({ id: "a", status: "done", updatedAt: at }));
});

test("While a teammate challenges a design, it runs, and speaks for the teammate too", () => {
  const review = states[2];
  const asked = (kind: "working" | "ready") => ({
    ...{ id: projectId, version, state: { kind } },
    by: { agentId: "b", orchestrator: "paseo" as const },
  });
  const design = (kind: "working" | "ready"): ShownDesign => ({
    ...{ id: projectId, projectId, taskId: "1", title: "Task" },
    ...{ path: "specs/task.md", createdAt: at, state: review },
    designer: { agentId: "a", orchestrator: "paseo" },
    opinion: asked(kind),
    builder: { requestId: projectId },
  });
  assert.equal(needsReview(design("working")), false);
  assert.equal(needsReview(design("ready")), true);
  const label = (kind: "working" | "ready") => designLabel(design(kind));
  assert.equal(label("working").label, "Getting a second opinion");
  assert.equal(label("working").tone, "running");
  assert.equal(label("ready").label, "Design to review");
  const agent = { id: "b", status: "done" as const, updatedAt: at };
  assert.ok(speaksFor(agent, [design("ready")]));
  assert.ok(!speaksFor({ ...agent, id: "c" }, [design("ready")]));
});

test("A teammate challenges one version of the design, and writes only its opinion", () => {
  const text = prompt({
    ...{ profile: "challenger", design: { kind: "challenge", version } },
    bot: { id: projectId, instructions: "Of the bot." },
    instructions: "Look at the data.",
  });
  for (const rule of [
    /^[/$]workbench:question Challenge a tech design before the owner approves it\. Do not change it/,
    new RegExp(`\`<file of the design>\`.*Stop.*shasum -a 256.*${version}`),
    /Write your opinion in `<file of the opinion>`.*Git ignores it/,
    /Change no other file, also not the design or \.gitignore, and commit nothing/,
    /at most five points, most serious first\. .*what goes wrong and in which case, and what to change/,
    /If you find nothing serious, write only that/,
    /Of the bot\.\nThe direction of the owner:\nLook at the data\.$/,
  ])
    assert.match(text, rule);
  assert.doesNotMatch(
    text,
    /worktree starts at|shared with other agents|git merge/,
  );
});

test("The label of a design says when it waits for the owner", () => {
  assert.deepEqual(
    states.map((state) => designLabel({ state }).label),
    [
      ...["Writing the design", "Writing the design", "Design to review"],
      ...["No design", "Design approved", "Started without a design"],
      "Design stopped",
    ],
  );
  const changed = designLabel({
    state: { kind: "approved", at, changed: true },
  });
  assert.deepEqual(
    [changed.tone, changed.label],
    ["waiting", "Design changed"],
  );
  assert.match(changed.detail!, /after you approved it/);
  assert.match(
    designLabel({
      byLead: true,
      state: { kind: "approved", at, changed: true },
    }).detail!,
    /after the Chief of Staff approved it/,
  );
  assert.equal(designLabel({ state: states[3] }).detail, "The file is empty.");
  for (const state of [states[2], states[3]])
    assert.equal(
      designLabel({ state: { ...state, failed: true } as DesignState }).tone,
      "failed",
    );
});
