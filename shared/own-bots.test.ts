import "../testing/setup.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  isListening,
  isOwnBot,
  mayBeClosed,
  readSubject,
  rightsOf,
  subjectsFor,
  whyNotStart,
} from "./own-bots.ts";
import { bot as anyBot, botRequest, type Bot } from "./schema/bots.ts";
import { kinds } from "./schema/kinds.ts";
import { type SavedEvent } from "./schema/own-bots.ts";
import { type OwnJob } from "./schema/own-job.ts";
import { profileOf } from "./schema/profiles.ts";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

const job: OwnJob = {
  ...{ when: "A new task comes in.", on: "task", writes: false },
  ...{ asks: false, perDay: 5 },
};

const bot = (more: Partial<Bot> = {}): Bot => ({
  ...{ id, sourceId: "/app", name: "Reader", picture: "shrimp" },
  ...{ kind: "own-job", comments: false, instructions: "Read it.", job },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...more,
});

const event = (n: number, more: Partial<SavedEvent> = {}): SavedEvent => ({
  ...{ id: n, at: "2026-01-01T10:00:00Z", kind: "task-new", title: "Issue" },
  ...{ task: "example/app#" + n, causes: [], ...more },
});

test("Only `writes` says what such a bot can do", () => {
  assert.equal(rightsOf({ writes: false }), "own-reader");
  assert.equal(rightsOf({ writes: true }), "own-writer");
  const { edits, pushes } = profileOf("own-reader");
  assert.deepEqual([edits, pushes], [false, false]);
  assert.equal(profileOf("own-writer").pushes, false);
});

test("Only this kind is a bot with a job of the owner", () => {
  for (const { id: kind } of kinds)
    assert.equal(isOwnBot(bot({ kind })), kind === "own-job", kind);
  assert.equal(isOwnBot(bot({ job: undefined })), false);
});

test("A bot has a job, a text or a skill, and no other kind has one", () => {
  const isFine = (value: object) =>
    botRequest.safeParse({ type: "save", bots: [value] }).success;
  assert.ok(isFine(bot()));
  const skill = { ...job, skill: "repair-docs" };
  assert.ok(isFine(bot({ instructions: "", job: skill })));
  for (const wrong of [
    bot({ job: undefined }),
    bot({ kind: "assistant" }),
    bot({ instructions: "" }),
    bot({ job: skill }),
    bot({ instructions: "", job: { ...skill, skill: "../other" } }),
    bot({ instructions: "", job: { ...skill, skill: ".." } }),
    bot({ job: { ...job, perDay: 0 } }),
    bot({ job: { ...job, perDay: 51 } }),
    bot({ job: { ...job, when: "Two\nlines" } }),
    bot({ job: { ...job, when: "x".repeat(301) } }),
    bot({ instructions: "x".repeat(3001) }),
  ])
    assert.ok(!isFine(wrong), JSON.stringify(wrong).slice(0, 300));
  // An earlier bot stays as it is.
  const { job: _, ...before } = bot({ kind: "assistant" });
  assert.deepEqual(anyBot.parse(before), before);
});

test("A bot listens only with a sentence, and while nobody paused or deleted it", () => {
  assert.ok(isListening(bot(), []));
  assert.ok(!isListening(bot(), [id]));
  assert.ok(!isListening(bot({ job: { ...job, when: undefined } }), []));
  assert.ok(!isListening(bot({ deleted: true }), []));
  assert.ok(!isListening(bot({ kind: "assistant" }), []));
});

test("A bot can start only on what the events are about", () => {
  const events = [
    event(1),
    event(1, { id: 2, kind: "task-closed" }),
    event(3, { task: undefined, pull: 7, kind: "ci-failed" }),
    event(4, { task: undefined, kind: "plan-over" }),
  ];
  assert.deepEqual(subjectsFor({ on: "task" }, events), ["task:example/app#1"]);
  assert.deepEqual(subjectsFor({ on: "pull" }, events), ["pull:7"]);
  assert.deepEqual(subjectsFor({ on: "project" }, events), ["project"]);
  assert.deepEqual(subjectsFor({ on: "project" }, []), []);
});

test("A subject that names nothing is no subject", () => {
  assert.deepEqual(readSubject("task:example/app#1"), {
    ...{ place: "task", task: "example/app#1" },
  });
  assert.deepEqual(readSubject("pull:7"), { place: "pull", pull: 7 });
  assert.deepEqual(readSubject("project"), { place: "project" });
  for (const wrong of ["", "pull:0", "pull:x", "task:", "main", "pull:7 "])
    assert.equal(readSubject(wrong), undefined, wrong);
});

test("Each reason why a bot does not start", () => {
  const why = (more: Partial<Parameters<typeof whyNotStart>[0]> = {}) =>
    whyNotStart({
      ...{ bot: bot(), events: [event(1)], on: "task:example/app#1" },
      ...{ open: [], sourceId: "/app", used: new Set(), ...more },
    });
  assert.equal(why(), undefined);
  const gone = /not in the project any more/;
  assert.match(why({ bot: undefined })!, gone);
  assert.match(why({ bot: bot({ deleted: true }) })!, gone);
  assert.match(why({ bot: bot({ sourceId: "/other" }) })!, gone);
  assert.match(why({ bot: bot({ kind: "assistant" }) })!, gone);
  for (const on of ["project", "pull:7", "nothing"])
    assert.match(why({ on })!, /does not work on that/);
  const on = "task:example/app#1";
  assert.match(why({ open: [{ botId: id, on }] })!, /did not end yet/);
  assert.equal(why({ open: [{ botId: other, on }] }), undefined);
  assert.equal(why({ open: [{ botId: id, on: "pull:7" }] }), undefined);
  assert.match(why({ used: new Set([1]) })!, /for this event already/);
  assert.match(
    why({ events: [event(1, { causes: [other, id] })] })!,
    /own work/,
  );
  assert.equal(why({ events: [event(1, { causes: [other] })] }), undefined);
});

test("Only a click, a closed task or a merge starts on a closed task", () => {
  assert.ok(mayBeClosed({ by: "you" }, []));
  const chief = { by: "chief" } as const;
  assert.ok(!mayBeClosed(chief, [event(1)]));
  assert.ok(mayBeClosed(chief, [event(1), event(2, { kind: "task-closed" })]));
  assert.ok(mayBeClosed(chief, [event(1, { kind: "pull-merged" })]));
  assert.ok(!mayBeClosed(chief, [event(1, { kind: "pull-closed" })]));
});
