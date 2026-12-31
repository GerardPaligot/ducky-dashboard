import "../../testing/setup.ts";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { studio, type Studio } from "../designs.fixture.ts";
import { setPlace } from "../local.fixture.ts";
import { folder } from "../../testing/folder.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import { withServices } from "../../shared/services.ts";
import { leadWorld, step } from "../roadmaps.fixture.ts";
import { splitWorld } from "../splits.fixture.ts";
import { broken, lead, mainAt } from "../workflows.fixture.ts";
import { guarded } from "../guarded.fixture.ts";
import { openActivity } from "./activity.ts";
import { openLessons } from "./lessons.ts";
import { openProjects } from "./projects.ts";
import { openWorkflows } from "./workflows.ts";
import { backUp, outgrown, releaseCopy } from "./backups.ts";
import {
  blockSince,
  formatOf,
  knowsLaunch,
  raiseForBot,
  raiseForLaunch,
  raiseForSteps,
  toolSince,
} from "./format.ts";

// A project with this many reviewers. `needsCopy` says if the release from before the
// step cannot read what the step stored.
async function project(
  t: TestContext,
  reviewers: number,
  settings: Partial<Workflow> = {},
) {
  const s = await studio(t, { settings: { openPR: true, ...settings } });
  await s.hire(reviewers);
  // Only what the step stores counts.
  s.sql("PRAGMA user_version = 8");
  backUp(s.dbPath, releaseCopy("older"));
  return { s, needsCopy: () => outgrown(s.dbPath, "older") };
}

const steps: Record<string, (s: Studio) => Promise<unknown>> = {
  "The workflow of a project": (s) =>
    s.post("workflows", { type: "save", workflow: s.workflow }),
  "The workflow of a task": (s) => s.launch(),
  "A planned agent": (s) => s.plan("before", s.approved()),
  "A design": (s) => s.start(),
};

for (const [name, store] of Object.entries(steps))
  test(`${name} with more than three reviewers needs a newer release`, async (t) => {
    const few = await project(t, 3);
    await store(few.s);
    assert.equal(few.needsCopy(), false);
    t.mock.timers.reset();
    const many = await project(t, 4);
    await store(many.s);
    assert.equal(many.needsCopy(), true);
    assert.equal(many.s.version(), 9);
  });

for (const [name, store] of Object.entries(steps))
  test(`${name} with a final check needs a newer release`, async (t) => {
    const { s, needsCopy } = await project(t, 1, { final: lead });
    await store(s);
    assert.equal(needsCopy(), true);
    assert.equal(s.version(), 11);
  });

const inDucky: Record<string, (s: Studio) => Promise<unknown>> = {
  "The workflow of a task": (s) => s.launch(),
  "A planned agent": (s) => s.plan("before", s.approved()),
  "A design": (s) => s.start(),
};

for (const [name, store] of Object.entries(inDucky))
  test(`${name} that is reviewed in Ducky needs a newer release`, async (t) => {
    const { s, needsCopy } = await project(t, 1);
    // An older release only ignores the setting.
    await setPlace(s);
    assert.equal(needsCopy(), false);
    s.state.inDucky = { summary: true };
    await store(s);
    assert.equal(needsCopy(), true);
    assert.equal(s.version(), 19);
  });

test("The choice of what to correct needs no newer release", async (t) => {
  const { s, needsCopy } = await project(t, 1);
  await setPlace(s, { in: "github", corrects: "bugs" });
  await s.launch();
  assert.equal(needsCopy(), false);
  assert.equal(s.version(), 8);
});

const withGuardian: Record<string, (s: Studio) => Promise<unknown>> = {
  "The workflow of a task": (s) => s.launch(),
  "A planned agent": (s) => s.plan("before", s.approved()),
  "A design": (s) => s.start(),
};

for (const [name, store] of Object.entries(withGuardian))
  test(`${name} with a review of the security needs a newer release`, async (t) => {
    const { s, needsCopy } = await project(t, 1);
    await guarded(s);
    // Only what the step stores counts.
    s.sql("PRAGMA user_version = 8");
    await store(s);
    assert.equal(needsCopy(), true);
    assert.equal(s.version(), 18);
  });

test("A check of the tests needs a newer release, in a workflow, alone and saved", () => {
  const alone = { profile: "test-checker", prompt: "" } as ApprovedLaunch;
  const next = { profile: "auto", prompt: "", workflow: { review: [alone] } };
  for (const launch of [alone, next as ApprovedLaunch]) {
    const db = new DatabaseSync(":memory:");
    raiseForLaunch(db, launch);
    assert.equal(formatOf(db), 29);
    db.close();
    assert.equal(knowsLaunch(28, launch), false);
    assert.equal(knowsLaunch(29, launch), true);
  }
  const db = openWorkflows(":memory:");
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  const saved = {
    ...{ sourceId: "/app", on: true, openPR: true },
    review: [first, second],
  };
  db.save(saved);
  assert.deepEqual(db.list(), [saved]);
  db.save({ ...saved, uses: { [second]: "test-checker" } });
  db.removeBot(first);
  const left = { ...saved, review: [second] };
  assert.deepEqual(db.list(), [
    { ...left, uses: { [second]: "test-checker" } },
  ]);
  // Without its bot, nothing of it stays.
  db.removeBot(second);
  assert.ok(!("uses" in db.list()[0]));
  db.close();
});

test("A saved workflow needs a newer release only with this choice", () => {
  const raised = (uses?: Record<string, "test-checker">) => {
    const db = new DatabaseSync(":memory:");
    raiseForSteps(db, { uses });
    const format = formatOf(db);
    db.close();
    return format;
  };
  assert.equal(raised(), 0);
  assert.equal(raised({ [crypto.randomUUID()]: "test-checker" }), 29);
});

test("A review of the interface needs a newer release, in a workflow and alone", () => {
  const alone = { profile: "interface-reviewer", prompt: "" } as ApprovedLaunch;
  const next = { profile: "auto", prompt: "", workflow: { review: [alone] } };
  for (const launch of [alone, next as ApprovedLaunch]) {
    const db = new DatabaseSync(":memory:");
    raiseForLaunch(db, launch);
    assert.equal(formatOf(db), 26);
    db.close();
    // A restore leaves it out of the copy of the release before.
    assert.equal(knowsLaunch(25, launch), false);
    assert.equal(knowsLaunch(26, launch), true);
  }
});

test("The evaluation of an idea needs a newer release", () => {
  const launch = { profile: "idea-evaluator", prompt: "" } as ApprovedLaunch;
  const db = new DatabaseSync(":memory:");
  raiseForLaunch(db, launch);
  assert.equal(formatOf(db), 31);
  db.close();
  assert.equal(knowsLaunch(30, launch), false);
  assert.equal(knowsLaunch(31, launch), true);
});

test("A test on known bugs needs a newer release", () => {
  for (const profile of ["commit-reviewer", "finding-matcher"] as const) {
    const launch = { profile, prompt: "" } as ApprovedLaunch;
    const db = new DatabaseSync(":memory:");
    raiseForLaunch(db, launch);
    assert.equal(formatOf(db), 28);
    db.close();
    assert.equal(knowsLaunch(27, launch), false);
    assert.equal(knowsLaunch(28, launch), true);
  }
});

const fixesIt = { profile: "security-fixer", bot: undefined } as const;

const ofGuardian: Record<string, (s: Studio) => Promise<unknown>> = {
  "A launch": (s) => s.launch({ ...s.approved(fixesIt), workflow: undefined }),
  "A planned agent": (s) =>
    s.plan("before", { ...s.approved(fixesIt), workflow: undefined }),
  "A design": (s) => s.start(s.form({}, fixesIt)),
};

for (const [name, store] of Object.entries(ofGuardian))
  test(`${name} that fixes a security problem needs a newer release, also without a bot`, async (t) => {
    const { s, needsCopy } = await project(t, 1);
    await store(s);
    assert.equal(needsCopy(), true);
    assert.equal(s.version(), 18);
  });

test("A proposed step of a Guardian needs a newer release", async (t) => {
  const l = await leadWorld(t);
  const version = () => {
    const db = new DatabaseSync(l.w.dbPath, { readOnly: true });
    const { user_version } = db.prepare("PRAGMA user_version").get()!;
    db.close();
    return user_version;
  };
  await l.propose([step(1)]);
  assert.equal(version(), 14);
  const [first, ...others] = l.w.bots;
  await l.ok("bots", {
    ...{ type: "save", bots: [{ ...first, kind: "guardian" }, ...others] },
  });
  // Only what the step stores counts, when the owner changes it and in a new proposal.
  l.w.sql("PRAGMA user_version = 14");
  const { id, version: seen, steps } = (await l.proposed())!;
  const [{ after, botId, key }] = steps;
  const edited = await l.send({
    ...{ type: "edit", id, version: seen, message: true },
    steps: [{ key, botId, use: "security-finder", after, direction: "" }],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(version(), 18);
  l.w.sql("PRAGMA user_version = 14");
  assert.equal((await l.propose([step(1)])).status, 200);
  assert.equal((await l.proposed())!.steps[0].use, "security-fixer");
  assert.equal(version(), 18);
});

test("A repair needs a newer release, with or without a workflow of a task before it", async (t) => {
  const { s, needsCopy } = await project(t, 1);
  s.state.health = mainAt("c", broken());
  await s.launch();
  assert.equal(needsCopy(), false);
  await s.launch(s.repair());
  assert.equal(needsCopy(), true);
  assert.equal(s.version(), 13);
});

test("What the reviews teach needs a newer release, and turning it on does not", async (t) => {
  const { s, needsCopy } = await project(t, 1);
  const { id: projectId } = s.project;
  await s.post("lessons", { type: "weekly", projectId, on: true });
  assert.equal(needsCopy(), false);
  s.services.readMergedTimes = async () =>
    [1, 2, 3].map((number) => ({ number, mergedAt: new Date().toISOString() }));
  const bot = { ...s.bots[0], id: crypto.randomUUID(), name: "Mole" };
  await s.post("bots", {
    ...{ type: "save", bots: [{ ...bot, kind: "assistant", comments: false }] },
  });
  await s.post("lessons", { type: "learn", projectId });
  assert.equal(needsCopy(), true);
  assert.equal(s.version(), 16);
});

test("The news of a default branch or of an account need a newer release", () => {
  const path = join(folder("news"), "ducky.sqlite");
  const activity = openActivity(path);
  const version = () => {
    const db = new DatabaseSync(path);
    const { user_version } = db.prepare("PRAGMA user_version").get()!;
    db.close();
    return Number(user_version);
  };
  const seen = { agents: {}, prs: {}, tasks: [] };
  const news = { item: "Main:example/app", title: "example/app" };
  activity.save(seen, [{ ...news, kind: "pr-failed" }]);
  assert.ok(version() < 13);
  activity.save(seen, [{ ...news, kind: "main-broken" }]);
  assert.equal(version(), 13);
  activity.save(seen, [{ ...news, kind: "quota-waiting" }]);
  assert.equal(version(), 15);
  activity.close();
});

test("An activity from before the merges of Ducky still shows", () => {
  const path = join(folder("older"), "ducky.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
    kind TEXT NOT NULL, item TEXT NOT NULL, title TEXT NOT NULL, url TEXT
  ) STRICT;
  INSERT INTO activity VALUES (1,'2026-01-01T00:00:00.000Z','pr-merged','a#1','Old',NULL)`);
  db.close();
  for (const _ of [1, 2]) {
    const activity = openActivity(path);
    assert.deepEqual(
      activity.list().map((a) => [a.title, a.detail]),
      [["Old", undefined]],
    );
    activity.close();
  }
});

test("A blocked agent needs the first release that knows its step and who wrote to it", () => {
  const at = "2026-03-10T10:00:00.000Z";
  const id = "00000000-0000-4000-8000-000000000001";
  const since = (step: Block["step"], ...by: ("lead" | "ducky")[]) =>
    blockSince({
      ...{ id, step, agentId: "a", updatedAt: at, at, said: "", why: "" },
      events: by.map((by) => ({
        ...{ kind: "sent", at, by, text: "Go on.", requestId: id },
      })),
    });
  assert.deepEqual([since("code"), since("open", "lead")], [17, 17]);
  assert.deepEqual([since("review"), since("fix", "lead")], [19, 19]);
  assert.equal(since("code", "ducky"), 20);
  assert.equal(since("design"), 23);
  const block = {
    ...{ id, step: "code" as const, agentId: "a", updatedAt: at, at },
    ...{ said: "", why: "", events: [] },
  };
  const go = { answer: "answer" as const, question: "Which?", message: "Red." };
  const answers = [{ ...go, reason: "Settled." }];
  assert.equal(blockSince({ ...block, answer: { at, answers } }), 23);
  const asked = { id: "ask", questions: ["Which?"] };
  assert.equal(blockSince({ ...block, asked }), 23);
});

test("A prompt that an older release finds too long needs a newer one", () => {
  const raised = (raise: (db: DatabaseSync) => void) => {
    const db = new DatabaseSync(":memory:");
    raise(db);
    const format = formatOf(db);
    db.close();
    return format;
  };
  const launch = (length: number, fix?: number) =>
    ({
      ...{ profile: "custom", prompt: "x".repeat(length) },
      ...(fix && {
        workflow: { fix: { prompt: "x".repeat(fix) } as ApprovedLaunch },
      }),
    }) as ApprovedLaunch;
  for (const [value, format] of [
    [launch(8192, 8192), 0],
    [launch(8193), 23],
    [launch(10, 8193), 23],
  ] as const) {
    assert.equal(
      raised((db) => raiseForLaunch(db, value)),
      format,
    );
    assert.equal(knowsLaunch(22, value), !format);
  }
  const { workflow } = launch(10, 8193);
  assert.equal(
    raised((db) => raiseForSteps(db, workflow)),
    23,
  );
});

test("Another tool or a longer model name needs a newer release, wherever it is stored", () => {
  const of = (provider: string, model?: string) => ({
    ...{ orchestrator: "orca" as const, provider, model },
  });
  const formats = (tool: ReturnType<typeof of>) => {
    const step = { ...tool, profile: "auto", prompt: "" } as ApprovedLaunch;
    const next = { ...of("claude"), profile: "auto", prompt: "" };
    const launches = [
      step,
      { ...next, designer: step } as ApprovedLaunch,
      { ...next, workflow: { review: [step] } } as ApprovedLaunch,
    ];
    const raised = [
      (db: DatabaseSync) =>
        raiseForBot(db, { kind: "builder", settings: tool }),
      ...launches.map((l) => (db: DatabaseSync) => raiseForLaunch(db, l)),
      (db: DatabaseSync) => raiseForSteps(db, { review: [step] }),
    ].map((raise) => {
      const db = new DatabaseSync(":memory:");
      raise(db);
      const format = formatOf(db);
      db.close();
      return format;
    });
    assert.deepEqual(
      launches.map((l) => knowsLaunch(34, l)),
      launches.map(() => toolSince(tool) < 35),
    );
    return raised;
  };
  for (const tool of [of("sample"), of("codex", "sample/large:free")])
    assert.deepEqual(formats(tool), [35, 35, 35, 35, 35]);
  for (const tool of [of("claude", "claude-opus-5-5[1m]"), of("codex")])
    assert.ok(formats(tool).every((format) => format < 35));
});

test("An assignment, a run and a default account raise the format for another tool", () => {
  for (const provider of ["sample", "codex"]) {
    const requestId = crypto.randomUUID();
    const tool = { orchestrator: "orca" as const, provider };
    const saves: ((db: ReturnType<typeof openProjects>) => unknown)[] = [
      (db) =>
        db.reserve(
          {
            ...{ ...tool, requestId, projectId: requestId, profile: "custom" },
            ...{ title: "Agent", createdAt: "2026-01-01", status: "uncertain" },
          },
          "digest",
        ),
      (db) =>
        db.reserveGlobal(
          { ...tool, requestId, profile: "custom", instructions: "" },
          "digest",
          "2026-01-01",
        ),
      (db) => db.preferAccount({ ...tool, sourceId: "/app", account: "one" }),
    ];
    for (const save of saves) {
      const path = join(folder("any-tool"), "ducky.sqlite");
      const projects = openProjects(path);
      const project = withServices({
        ...{ id: requestId, name: "App", sourceId: "/app" },
        ...{ workspaceId: "/app", workspaceName: "Main" },
        ...{ repository: "example/app", tasks: { tracker: "github" } },
      });
      projects.save(project);
      save(projects);
      const db = new DatabaseSync(path);
      assert.equal(formatOf(db) === 35, provider === "sample");
      db.close();
    }
  }
});

test("A Gardener needs a newer release, and its start without a click does not", async (t) => {
  const { s, needsCopy } = await project(t, 1);
  const { id: projectId } = s.project;
  await s.post("garden", { type: "starts", projectId, after: 20 });
  assert.equal(needsCopy(), false);
  const bot = { ...s.bots[0], id: crypto.randomUUID(), name: "Moss" };
  const saved = await s.post("bots", {
    ...{ type: "save", bots: [{ ...bot, kind: "gardener", comments: false }] },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(needsCopy(), true);
  assert.equal(s.version(), 32);
});

test("A cleanup and its final check, a look, and a rule that is a structure or a type need a newer release", () => {
  const raised = (raise: (db: DatabaseSync) => void) => {
    const db = new DatabaseSync(":memory:");
    raise(db);
    const format = formatOf(db);
    db.close();
    return format;
  };
  const launch = (more: object) =>
    ({ profile: "custom", prompt: "Do it.", ...more }) as ApprovedLaunch;
  const checked = { workflow: { final: { check: { cleanup: true } } } };
  for (const more of [
    { cleanup: true },
    checked,
    { profile: "cleanup-finder" },
  ]) {
    const value = launch(more);
    assert.equal(
      raised((db) => raiseForLaunch(db, value)),
      32,
    );
    assert.equal(knowsLaunch(31, value), false);
    assert.equal(knowsLaunch(32, value), true);
  }
  assert.equal(
    raised((db) => raiseForSteps(db, launch(checked).workflow)),
    32,
  );
  for (const how of ["structure", "type", "check", "test", "text"] as const) {
    const path = join(folder("rules-" + how), "ducky.sqlite");
    const lessons = openLessons(path);
    lessons.add({
      ...{ id: crypto.randomUUID(), projectId: crypto.randomUUID() },
      ...{ createdAt: new Date().toISOString(), pulls: [], rules: [] },
      state: { kind: "working" },
    });
    const [{ id }] = lessons.list();
    lessons.change(id, ["working"], {
      rules: [
        {
          ...{ id: crypto.randomUUID(), type: "add", how, text: "Use UTC." },
          ...{ file: "src/a.ts", comments: [] },
        },
      ],
    });
    lessons.close();
    const db = new DatabaseSync(path);
    assert.equal(
      formatOf(db) === 32,
      how === "structure" || how === "type",
      how,
    );
    db.close();
  }
});

test("A rule that Ducky follows, and a change of it, need no newer release", () => {
  const path = join(folder("followed"), "ducky.sqlite");
  const at = new Date().toISOString();
  const [id, rule, projectId] = [1, 2, 3].map(() => crypto.randomUUID());
  // As the release before left it.
  const older = new DatabaseSync(path);
  older.exec(
    "CREATE TABLE lessons (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL) STRICT",
  );
  const text = { text: "Use UTC.", file: "src/a.ts" };
  older.prepare("INSERT INTO lessons VALUES (?,?,?)").run(
    ...[id, projectId],
    JSON.stringify({
      ...{
        id,
        projectId,
        createdAt: at,
        pulls: [],
        state: { kind: "working" },
      },
      rules: [{ ...text, id: rule, type: "add", how: "test", comments: [] }],
    }),
  );
  older.close();
  const lessons = openLessons(path);
  assert.equal(lessons.of(projectId)[0].rules[0].id, rule);
  const nothing = { pulls: [], comments: [] };
  lessons.learn(
    [
      {
        ...{ id: rule, projectId, lesson: id, pull: 1, mergedAt: at },
        ...{ commit: "a".repeat(40), subjects: ["code"], before: nothing },
      },
    ],
    [],
  );
  const none = { count: 0, of: 0 };
  lessons.change(
    id,
    ["working"],
    {
      rules: [
        {
          ...{
            ...text,
            id: crypto.randomUUID(),
            type: "remove",
            reason: "Old.",
          },
          ...{ changes: rule, comments: [], again: true },
          today: {
            ...text,
            quote: "Use UTC",
            how: "structure",
            since: none,
            before: none,
          },
        },
      ],
      state: { kind: "proposed", at },
    },
    {
      looks: [{ lesson: id, rule, at, ...nothing }],
      rules: [{ id: rule, end: { at, why: "gone" } }],
    },
  );
  assert.equal(lessons.learnedOf(projectId)[0].end!.why, "gone");
  assert.equal(lessons.looksOf(projectId).length, 1);
  // One that ended stays as it is, also after the same merge again.
  lessons.learn([], [{ id: rule, end: { at, why: "changed", pull: 2 } }]);
  assert.equal(lessons.learnedOf(projectId)[0].end!.why, "gone");
  lessons.close();
  const db = new DatabaseSync(path);
  assert.equal(formatOf(db), 0);
  db.close();
});

test("A split needs a newer release", async (t) => {
  const s = await splitWorld(t);
  s.w.sql("PRAGMA user_version = 8");
  backUp(s.w.dbPath, releaseCopy("older"));
  const needsCopy = () => outgrown(s.w.dbPath, "older");
  // An older release only ignores the setting.
  const { sourceId } = s.w.project;
  const { status } = await s.w.post("workflows", {
    ...{ type: "refining", sourceId, on: false },
  });
  assert.equal(status, 200);
  assert.equal(needsCopy(), false);
  await s.refine();
  assert.equal(needsCopy(), true);
  const db = new DatabaseSync(s.w.dbPath);
  assert.equal(formatOf(db), 37);
  db.close();
});
