import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { privateNames } from "../services/index.ts";
import { chatPrompt, chatRules, leadJob } from "./chat.ts";
import * as compass from "./compass.ts";
import { judgeMethod } from "./completions.ts";
import { asCleanupLesson, finderMethod } from "./garden.ts";
import { launchPrompt } from "./launch.ts";
import { leakIn, lessonMethod } from "./lessons.ts";
import { fillLocal } from "./local.ts";
import { lists, messages, rareMessages } from "./prompts.fixture.ts";
import {
  instructionLimit,
  promptLimit,
  type LaunchRequest,
} from "./schema/launch.ts";
import { mostRules, type Lesson } from "./schema/lessons.ts";
import { canPost, type ProfileId, profiles } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { ruleTextLimit, whatLimit } from "./schema/rule-parts.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { withServices } from "./services.ts";
import { withOwnLists } from "./tasks.ts";

// Where a text names the lists of the owner, and where it does not.

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const revision = "a".repeat(40);
const at = "2026-01-01T00:00:00Z";
const long = (n: number) => "x".repeat(n);
const names = /your own list|My own list/;

const own = { tracker: "mylist", id: uuid(1) };
const asana = { tracker: "asana", kind: "project", id: "7" };
const ownTask = (id: string) => `mylist:${uuid(1)}:${id}`;

const project = (
  n: number,
  tasks: object,
  repository = "example/app",
  sourceId = "/app",
): DuckyProject =>
  withServices({
    ...{ id: uuid(n), name: "App " + n, repository, sourceId },
    ...{ workspaceId: "/w" + n, workspaceName: "Main" },
    tasks: tasks as DuckyProject["tasks"],
  });

const marks = (...projects: DuckyProject[]) =>
  withOwnLists(projects).map((p) => p.ownLists);

function launch(
  of: DuckyProject,
  request: Partial<LaunchRequest>,
  {
    lesson,
    local,
    unread,
  }: { lesson?: Lesson; local?: string; unread?: true } = {},
) {
  const url = `https://github.com/${of.repository}/pull/13`;
  const data: Snapshot = {
    ...{ agents: [], errors: {}, tasks: [], projects: [of] },
    findings: [{ url, open: [5], requestId: uuid(9) }],
    lessons: lesson && { list: [lesson], weekly: [] },
    prs: unread
      ? []
      : [
          {
            ...{ number: 13, title: "Title", url, branch: "topic" },
            ...{ baseRefName: "main", headRefOid: revision, review: "unknown" },
            isCrossRepository: false,
          },
        ],
  };
  return launchPrompt(
    {
      ...{ requestId: uuid(9), projectId: of.id, orchestrator: "paseo" },
      ...{ profile: "auto", provider: "codex", instructions: "" },
      ...{ lessons: lesson?.id, ...request },
    },
    ...([data, false, local] as const),
  );
}

const pull = { prNumber: 13, revision };
const comments = { account: "a".repeat(39), audience: "public" } as const;

const lessonOf = (rules: Lesson["rules"]): Lesson => ({
  ...{ id: uuid(50), projectId: uuid(2), createdAt: at, pulls: [], rules },
  state: { kind: "proposed", at },
});

const cleanup = asCleanupLesson({
  ...{ id: uuid(5), projectId: uuid(2), look: uuid(6), createdAt: at },
  ...{ kind: "workaround", title: long(100), wrong: long(500) },
  ...{ what: long(whatLimit), gain: long(300), risk: long(300) },
  places: Array.from({ length: 200 }, () => ({ file: long(160), line: 99999 })),
  rule: {
    ...{ how: "text", text: long(ruleTextLimit), file: long(160) },
    why: long(200),
    replaces: { file: long(160), text: long(ruleTextLimit) },
  },
  state: { kind: "proposed", at },
});

const rules = lessonOf(
  Array.from({ length: mostRules }, (_, i) => ({
    ...{ id: uuid(60 + i), type: "add", how: "test", file: "src/a.test.ts" },
    ...{ text: long(ruleTextLimit), comments: [{ id: i, pull: i }] },
    answer: "accepted",
  })),
);

// Every text that says what must stay private, by name.
const textsOf = (of: DuckyProject, taskId?: string) => {
  const { ownLists } = of;
  const chat = { bot: { id: "", instructions: "" }, instructions: "" };
  const given = { address: "http://ducky", key: "k", ownLists };
  const at = (profile: ProfileId, more = {}, local?: string) =>
    launch(of, { ...pull, profile, taskId, ...more }, { local });
  return {
    "posted review": at("reviewer", { comments }),
    "review in Ducky": at("reviewer", { prNumber: undefined }, "topic"),
    "fixes in Ducky": at("findings-fixer", { prNumber: undefined }, "topic"),
    "fix of the comments": at("review-fixer"),
    "fix of the findings": at("findings-fixer"),
    "last fixes": at("final-fixer"),
    "check of a result": at("result-checker"),
    ...(!taskId && {
      conversation: chatPrompt(of, chat, false),
      "conversation that leads": chatPrompt(of, chat, false, leadJob),
      "rules to copy": chatRules(of),
      rules: launch(of, {}, { lesson: rules }),
      cleanup: launch(of, { cleanup: true }, { lesson: cleanup }),
      "job to learn": lessonMethod({
        ...{ ...given, principles: "P.md", repository: of.repository },
      }),
      "job to clean": finderMethod({ ...given, principles: "P.md" }),
      "job of the compass": compass.finderMethod("", "", ownLists),
      "situations of the compass": compass.writerMethod("", "", ownLists),
      "check without a task": judgeMethod(ownLists),
    }),
  };
};

test("A project is near a list of the owner by its own tasks, its repository or its folder", () => {
  const near = project(2, asana);
  assert.deepEqual(marks(near, project(3, own)), [true, true]);
  // The same repository in another folder, and another one in the same folder.
  assert.deepEqual(marks(near, project(3, own, "Example/App", "/b")), [
    ...[true, true],
  ]);
  assert.deepEqual(marks(near, project(3, own, "example/b")), [true, true]);
  assert.deepEqual(marks(near, project(3, own, "example/b", "/b")), [
    ...[undefined, true],
  ]);
  assert.deepEqual(marks(near, project(3, asana)), [undefined, undefined]);
});

test("Without such a list near it, no text names one", () => {
  const [far] = withOwnLists([
    project(2, asana),
    project(3, own, "example/b", "/b"),
  ]);
  assert.deepEqual(far, project(2, asana));
  for (const taskId of [undefined, "42"])
    for (const [name, text] of Object.entries(textsOf(far, taskId)))
      assert.doesNotMatch(text, names, name);
  for (const list of lists)
    for (const [name, text] of [...messages(list), ...rareMessages(list)])
      assert.doesNotMatch(text, names, name);
  assert.equal(privateNames(), "Asana");
});

test("Each text names the list where the project or another one near it has one", () => {
  const [near, home] = withOwnLists([project(2, asana), project(3, own)]);
  for (const of of [near, home])
    for (const [name, text] of Object.entries(textsOf(of)))
      assert.match(text, names, name);
});

test("The task of an agent is enough to name its list", () => {
  const alone = project(2, asana);
  assert.equal(alone.ownLists, undefined);
  for (const [name, text] of Object.entries(textsOf(alone, ownTask("12"))))
    assert.match(text, names, name);
});

test("A title says that it is from a list of the owner only when it is", () => {
  const text = "It is about the login of the app.";
  assert.equal(
    leakIn(text, ["Login of the app"]),
    "the title of a task in Asana or Ducky",
  );
  assert.equal(
    leakIn(text, [{ ownList: "Login of the app" }]),
    "the title of a task in Asana or My own list or Ducky",
  );
  // The checks know every list, also where no text names one.
  assert.match(leakIn(`See ${ownTask("12")}.`) ?? "", /a link to a task in My/);
});

test("The longest prompts of a project with a list of the owner still fit", () => {
  const instructions = long(instructionLimit.project);
  const filled = {
    ...{ address: "http://127.0.0.1:41790", commit: revision },
    ...{ key: "k".repeat(43), fixKey: "k".repeat(43), pull: "#123456" },
  };
  const fits = (name: string, text: string, most = promptLimit.project) =>
    assert.ok(text.length <= most, `${name}: ${text.length}`);
  const repository = "o".repeat(12) + "/" + "r".repeat(16);
  const [home] = withOwnLists([project(2, own, repository)]);
  const [usual] = withOwnLists([project(2, own)]);
  // The longest ID that a list can have.
  const more = { instructions, taskId: ownTask("1".repeat(128)) };
  for (const worktreeId of [undefined, "/topic"]) {
    const given = { ...pull, ...more, worktreeId };
    for (const { id: profile } of profiles.filter((p) => canPost(p.id))) {
      fits(profile, launch(home, { ...given, profile, comments }));
      const inDucky = { ...given, profile, prNumber: undefined };
      fits(
        `${profile} in Ducky`,
        fillLocal(launch(home, inDucky, { local: "topic" }), filled),
      );
    }
    for (const profile of [
      ...["perf-improver", "security-fixer", "security-finder"],
      "review-fixer",
    ] as const)
      // Without its pull request, as in `launch.test.ts`.
      fits(profile, launch(usual, { ...given, profile }, { unread: true }));
    const fixes = { ...given, prNumber: undefined };
    fits(
      "fixes in Ducky",
      fillLocal(
        launch(home, { ...fixes, profile: "review-fixer" }, { local: "topic" }),
        filled,
      ),
    );
  }
  const brief = { instructions: long(1500) };
  fits("rules", launch(home, brief, { lesson: rules }));
  fits(
    "cleanup",
    launch(home, { ...brief, cleanup: true }, { lesson: cleanup }),
    promptLimit.opens,
  );
});
