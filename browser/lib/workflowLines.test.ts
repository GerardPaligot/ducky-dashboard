import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { codeName, codeOf } from "../../services/index.ts";
import { folderRepository } from "../../services/none/index.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type KindId } from "../../shared/schema/kinds.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { teamId } from "../../shared/schema/team.ts";
import {
  author,
  type ShownRun,
  type Workflow,
} from "../../shared/schema/workflows.ts";
import { withServices } from "../../shared/services.ts";
import { cannotWork, setupOf, workflowLines } from "./workflowLines.ts";
import { type WorkflowLineId } from "../../shared/state/setup-line.ts";

const project: DuckyProject = withServices({
  id: "00000000-0000-4000-8000-000000000009",
  ...{ name: "Songs", repository: "example/songs", sourceId: "songs" },
  ...{ workspaceName: "Main", workspaceId: "main" },
  tasks: { tracker: "github" },
});
const alone: DuckyProject = {
  ...project,
  repository: folderRepository("/work/songs"),
};
const myTeam = { ...project, id: teamId, sourceId: teamId };

const bot = (name: string, kind: KindId, more: Partial<Bot> = {}): Bot => ({
  ...{ id: name.toLowerCase(), sourceId: "songs", name, kind },
  ...{ picture: "cat", instructions: "", comments: true },
  settings: { provider: "claude", orchestrator: "paseo", account: "" },
  ...more,
});
const bots = [
  bot("Builder", "implementer"),
  bot("Reader", "reviewer"),
  bot("Keeper", "reviewer"),
  bot("Judge", "chief"),
];
const empty: Workflow = { sourceId: "songs", on: true, openPR: true };
const full: Workflow = {
  ...empty,
  review: ["reader", "keeper"],
  fix: author,
  final: "judge",
  conflicts: "builder",
};

type Extra = {
  bots?: Bot[];
  of?: DuckyProject;
  workflows?: Partial<NonNullable<Snapshot["workflows"]>>;
  more?: Partial<Snapshot>;
};
function linesOf(saved: Workflow, extra: Extra = {}) {
  const of = extra.of ?? project;
  const data = {
    ...{ agents: [], tasks: [], prs: [], errors: {} },
    ...{ projects: [of], bots: extra.bots ?? bots },
    workflows: { saved: [saved], runs: [], ...extra.workflows },
    ...extra.more,
  } as unknown as Snapshot;
  const { steps, anyTime } = workflowLines(of, data, setupOf(of, data));
  const all = [...steps, ...anyTime];
  return {
    steps: steps.map((l) => l.title),
    anyTime: anyTime.map((l) => l.title),
    all,
    line: (id: WorkflowLineId) => all.find((l) => l.id === id)!,
    // What a closed line shows.
    state(id: WorkflowLineId) {
      const { bots = [], mark, says } = this.line(id);
      return [mark, says ?? bots.map((b) => b.name).join(", ")];
    },
  };
}
const merging = (by: "you" | "lead") => ({
  merging: [{ sourceId: "songs", by, guarded: [] }],
});

test("the lines are in the order of the work", () => {
  const { anyTime, steps } = linesOf(full);
  assert.deepEqual(steps, [
    ...["Design", "Code", "Pull request", "Review"],
    ...["Findings", "Final check", "Merge"],
  ]);
  assert.deepEqual(anyTime, [
    ...["Conflicts", "Blocked agent", "Rules from the reviews"],
    ...["Cleanups", "Principles and goals"],
  ]);
});

test("each line says who does it now", () => {
  const { state } = linesOf(full);
  const lines = linesOf(full);
  const said = (id: WorkflowLineId) => state.call(lines, id);
  assert.deepEqual(said("design"), ["off", "Nobody"]);
  assert.deepEqual(said("code"), ["on", "The bot that you choose"]);
  assert.deepEqual(said("pull"), ["on", "Opens by itself"]);
  assert.deepEqual(said("review"), ["on", "Reader, Keeper"]);
  assert.deepEqual(said("fix"), ["on", "The bot that wrote the code"]);
  assert.deepEqual(said("final"), ["on", "Judge"]);
  assert.deepEqual(said("merge"), ["you", "You"]);
  assert.deepEqual(said("conflicts"), ["on", "Builder"]);
  assert.deepEqual(said("blocked"), ["you", "You"]);
  assert.deepEqual(said("lessons"), ["off", "Nobody"]);
  assert.deepEqual(said("compass"), ["off", "Nobody"]);
  assert.ok(!lines.all.some(cannotWork));
});

test("a step that the owner took over needs the owner, and the other way round", () => {
  const you = linesOf({ ...full, openPR: false });
  assert.deepEqual(you.state("pull"), ["you", "You"]);
  const lead = linesOf(full, {
    workflows: {
      ...merging("lead"),
      answering: [{ sourceId: "songs", by: "lead" }],
    },
  });
  assert.deepEqual(lead.state("merge"), ["on", "Chief of Staff"]);
  assert.deepEqual(lead.state("blocked"), ["on", "Chief of Staff"]);
});

test("the Chief of Staff can answer a blocked agent after the owner", () => {
  const says = ["on", "You, then the Chief of Staff"];
  const state = (sourceId: string, extra: Extra = {}) =>
    linesOf(
      { ...full, sourceId },
      { ...extra, workflows: { answering: [{ sourceId, by: "later" }] } },
    ).state("blocked");
  assert.deepEqual(state("songs"), says);
  // Nobody else answers without one.
  assert.deepEqual(state("songs", { bots: [] }), ["you", "You"]);
  assert.deepEqual(state(teamId, { of: myTeam }), says);
});

test("the line of the reviews says when the Chief of Staff chooses them", () => {
  const by = (saved: Workflow, bots?: Bot[]) =>
    linesOf(saved, {
      bots,
      workflows: {
        places: [
          { sourceId: "songs", in: "github", summary: true, chooses: "lead" },
        ],
      },
    }).line("review").only;
  assert.equal(by(full), "that the Chief of Staff chooses");
  const others = bots.filter((b) => b.kind !== "chief");
  assert.equal(by({ ...full, final: undefined }, others), undefined);
  // One alone always reviews.
  assert.equal(by({ ...full, review: ["reader"] }), undefined);
  assert.equal(linesOf(full).line("review").only, undefined);
});

test("the merge needs a final check", () => {
  const { final: _, ...without } = full;
  const you = linesOf(without);
  assert.deepEqual(you.state("merge"), ["you", "You"]);
  assert.ok(!cannotWork(you.line("merge")));
  const lead = linesOf(without, { workflows: merging("lead") });
  assert.deepEqual(lead.state("merge"), ["you", "Cannot work"]);
  assert.ok(cannotWork(lead.line("merge")));
  assert.equal(lead.line("merge").note?.go, "final");
});

test("an off workflow turns each line off, but not the rules from the reviews", () => {
  const helper = bot("Helper", "assistant");
  const { all, state } = linesOf(
    { ...full, on: false },
    {
      bots: [...bots, helper],
      more: { lessons: { list: [], weekly: [project.id] } },
    },
  );
  assert.deepEqual(
    all.filter((l) => l.mark !== "off").map((l) => [l.id, l.says]),
    [["lessons", "Every week"]],
  );
  // The lines still say what they would do.
  assert.deepEqual(state.call(linesOf({ ...full, on: false }), "review"), [
    "off",
    "Reader, Keeper",
  ]);
});

test("a review in Ducky comes before the pull request", () => {
  const { steps } = linesOf(full, {
    workflows: {
      places: [{ sourceId: "songs", in: "ducky", summary: true }],
    },
  });
  assert.deepEqual(steps, [
    ...["Design", "Code", "Review", "Findings"],
    ...["Pull request", "Final check", "Merge"],
  ]);
});

test("a project without a code service has no line for a pull request", () => {
  const { anyTime, state, steps } = linesOf(full, { of: alone });
  assert.deepEqual(steps, [
    ...["Design", "Code", "Review", "Findings", "Final check", "Merge"],
  ]);
  assert.deepEqual(anyTime, ["Blocked agent"]);
  assert.deepEqual(state.call(linesOf(full, { of: alone }), "merge"), [
    "you",
    "You",
  ]);
});

test("a project without bots says what each step lacks", () => {
  const lines = linesOf({ ...empty, on: false }, { bots: [] });
  assert.ok(lines.all.every((l) => l.mark === "off"));
  assert.deepEqual(lines.state("code"), ["off", "Nobody"]);
  assert.ok(lines.line("code").missing);
  assert.ok(lines.line("review").missing);
  assert.deepEqual(lines.line("final").missing, ["final-checker"]);
  // The bot that wrote the code can do these.
  assert.equal(lines.line("fix").missing, undefined);
  assert.equal(lines.line("conflicts").missing, undefined);
  const on = linesOf(empty, { bots: [] });
  assert.ok(cannotWork(on.line("code")));
  assert.ok(!cannotWork(on.line("design")));
});

test("a bot that does not fit any more leaves its step, which says why", () => {
  const changed = bots.map((b) =>
    b.id === "judge" || b.id === "keeper" ? { ...b, kind: "implementer" } : b,
  ) as Bot[];
  const lines = linesOf(full, { bots: changed });
  assert.deepEqual(lines.state("final"), ["you", "Cannot work"]);
  assert.match(lines.line("final").note!.text, /Judge is an Implementer/);
  assert.equal(lines.line("final").note!.remove, true);
  // The other reviewer still reviews.
  assert.deepEqual(lines.state("review"), ["you", "Reader"]);
  assert.match(lines.line("review").note!.text, /Keeper/);
  assert.ok(cannotWork(lines.line("review")));
});

test("an Architect with another tool than the builder cannot work", () => {
  const settings = { ...bots[0]!.settings, orchestrator: "orca" };
  const design = { ...full, design: "sage" };
  const same = linesOf(design, { bots: [...bots, bot("Sage", "architect")] });
  assert.deepEqual(same.state("design"), ["on", "Sage"]);
  const other = linesOf(design, {
    bots: [...bots, bot("Sage", "architect", { settings })],
  });
  assert.deepEqual(other.state("design"), ["you", "Cannot work"]);
  assert.equal(other.line("design").note!.go, "team");
});

test("the findings need reviewers that post them, except in Ducky", () => {
  const quiet = (...ids: string[]) =>
    bots.map((b) => (ids.includes(b.id) ? { ...b, comments: false } : b));
  const { review: _, ...without } = full;
  const nobody = linesOf(without);
  assert.deepEqual(nobody.state("fix"), ["off", "Nobody reviews"]);
  assert.equal(nobody.line("fix").note?.go, "review");
  const some = linesOf(full, { bots: quiet("keeper") });
  assert.deepEqual(some.state("fix"), ["on", "The bot that wrote the code"]);
  assert.match(some.line("fix").note!.text, /^Keeper does not post comments/);
  assert.ok(!cannotWork(some.line("fix")));
  const all = linesOf(full, { bots: quiet("reader", "keeper") });
  assert.deepEqual(all.state("fix"), ["you", "Cannot work"]);
  assert.ok(all.line("fix").note!.text.includes(codeName()));
  const inDucky = linesOf(full, {
    bots: quiet("reader", "keeper"),
    workflows: {
      places: [{ sourceId: "songs", in: "ducky", summary: true }],
    },
  });
  assert.equal(inDucky.line("fix").note, undefined);
});

test("the line of the findings says when the author does not correct everything", () => {
  const only = (corrects?: "bugs", saved = full) =>
    linesOf(saved, {
      workflows: {
        places: [{ sourceId: "songs", in: "ducky", summary: true, corrects }],
      },
    }).line("fix").only;
  assert.equal(only("bugs"), "bugs and missing tests");
  assert.equal(only(), undefined);
  // Nobody corrects anything.
  assert.equal(only("bugs", { ...full, fix: undefined }), undefined);
});

test("My team leaves some choices to each project", () => {
  const own = bots.map((b) => ({ ...b, sourceId: teamId }));
  const lines = linesOf(
    { ...full, sourceId: teamId },
    { bots: own, of: myTeam },
  );
  assert.deepEqual(lines.state("merge"), ["on", "In each project"]);
  assert.deepEqual(lines.state("lessons"), ["on", "In each project"]);
  assert.deepEqual(lines.state("review"), ["on", "Reader, Keeper"]);
  const lead = linesOf(
    { ...full, sourceId: teamId },
    {
      ...{ bots: own, of: myTeam },
      workflows: { answering: [{ sourceId: teamId, by: "lead" }] },
    },
  );
  assert.deepEqual(lead.state("blocked"), ["on", "Chief of Staff"]);
  // Without a Chief of Staff here, a project that follows can still have its own.
  const place = { in: "github", summary: true, chooses: "lead" } as const;
  const review = linesOf(
    { ...full, sourceId: teamId, final: undefined },
    {
      ...{ bots: own.filter((b) => b.kind !== "chief"), of: myTeam },
      workflows: { places: [{ sourceId: teamId, ...place }] },
    },
  ).line("review");
  assert.equal(review.only, "that the Chief of Staff chooses");
});

test("the rules from the reviews say how far they are", () => {
  const says = (state: Lesson["state"], runs: unknown[] = []) => {
    const lesson = {
      ...{ id: "one", projectId: project.id, createdAt: "", pulls: [] },
      ...{ rules: [{ id: "a" }, { id: "b" }], state },
    } as unknown as Lesson;
    return linesOf(full, {
      bots: [...bots, bot("Helper", "assistant")],
      workflows: { runs: runs as ShownRun[] },
      more: { lessons: { list: [lesson], weekly: [] } },
    }).state("lessons");
  };
  const at = "2026-07-01T10:00:00Z";
  assert.deepEqual(says({ kind: "working" }), ["on", "An agent reads"]);
  assert.deepEqual(says({ kind: "proposed", at }), [
    "you",
    "2 proposals for you",
  ]);
  assert.deepEqual(says({ kind: "stopped", at, reason: "No." }), [
    "you",
    "Stopped",
  ]);
  assert.deepEqual(says({ kind: "empty", at }), ["off", "When you ask"]);

  // Accepted, until a pull request has them.
  const launch = "00000000-0000-4000-8000-0000000000b1";
  const applied = { kind: "applied", at, launch } as const;
  const run = { id: launch, state: { kind: "working" } };
  const pull = { url: codeOf(project.repository).pull.url("example/songs", 7) };
  assert.deepEqual(says(applied, [run]), ["on", "An agent writes them"]);
  assert.deepEqual(says(applied), ["you", "Not in the project yet"]);
  assert.deepEqual(says(applied, [{ ...run, pull }]), ["off", "When you ask"]);
});

test("the line of the rules says how many Ducky follows and how many come back", () => {
  const says = (
    states: { back?: number; early?: number; less?: number; gone?: number },
    more: object = {},
  ) => {
    const none = { back: 0, early: 0, less: 0, never: 0, gone: 0 };
    const followed = [
      { projectId: project.id, states: { ...none, ...states } },
    ];
    return linesOf(full, {
      bots: [...bots, bot("Helper", "assistant")],
      more: { lessons: { list: [], weekly: [], followed, ...more } },
    }).state("lessons");
  };
  const weekly = { weekly: [project.id] };
  assert.deepEqual(says({ back: 2, early: 5, less: 7, gone: 3 }), [
    ...["off", "14 rules · 2 come back"],
  ]);
  assert.deepEqual(says({ back: 1 }, weekly), ["on", "1 rule · 1 comes back"]);
  assert.deepEqual(says({ less: 14 }, weekly), ["on", "14 rules"]);
  // The project has none of them any more.
  assert.deepEqual(says({ gone: 3 }), ["off", "When you ask"]);
  // What waits or works comes first.
  const state = { kind: "proposed", at: "2026-07-01T10:00:00Z" };
  const lesson = { projectId: project.id, rules: [{}, {}], state };
  assert.deepEqual(says({ back: 2 }, { list: [lesson] }), [
    ...["you", "2 proposals for you"],
  ]);
});

test("a reviewer that got another kind takes no other review with it", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const usesOf = (kind: KindId) =>
    setupOf(project, {
      bots: [bot("Tester", kind, { id })],
      workflows: {
        saved: [{ ...empty, review: [id], uses: { [id]: "test-checker" } }],
        runs: [],
      },
    } as unknown as Snapshot).workflow.uses;
  assert.deepEqual(usesOf("tester"), { [id]: "test-checker" });
  assert.equal(usesOf("reviewer"), undefined);
});
