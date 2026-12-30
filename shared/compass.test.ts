import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  changesFile,
  compassProblem,
  fillFiles,
  linesAfter,
  principleIn,
  readCompass,
  renderCompass,
} from "./compass.ts";
import { compassNames } from "./launch-compass.ts";
import { compassLimits, type CompassLine } from "./schema/compass.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";

const text = `Our words.

## Offline first
- When: a feature needs data
- Choose: data on the phone
- Over: a call to the server
- Cost: a bigger app

Why: gardens have no network.

## Small steps
- Choose: one change
`;

const read = (value = text) => {
  const file = readCompass(value, "principles");
  assert.ok(file.state === "ready");
  return file.lines;
};

test("A file is read by its headings, and written back as it was", () => {
  const lines = read();
  assert.deepEqual(
    lines.map((l) => l.name),
    ["Offline first", "Small steps"],
  );
  assert.equal(lines[0].fields.over, "a call to the server");
  assert.deepEqual(lines[1].fields, { choose: "one change" });
  assert.equal(renderCompass(text, lines, "principles"), text);
});

test("A changed line loses nothing of the others", () => {
  const [offline, small] = read();
  const added = {
    ...{ name: "One photo", raw: undefined },
    fields: { when: "a", choose: "b", over: "c", cost: "d" },
  };
  const next = renderCompass(text, [small, added, offline], "principles");
  assert.ok(next.startsWith("Our words.\n\n## Small steps"));
  assert.ok(next.includes("Why: gardens have no network."));
  assert.deepEqual(
    read(next).map((l) => l.name),
    ["Small steps", "One photo", "Offline first"],
  );
  assert.deepEqual(read(next)[1].fields, added.fields);
  assert.match(renderCompass(undefined, [added], "principles"), /^# Princ/);
});

test("The command of a goal comes back as it was", () => {
  const fields = { for: "a", measure: "b", command: "npm run x | wc -l" };
  const file = renderCompass(undefined, [{ name: "Fast", fields }], "goals");
  assert.match(file, /- Command: `npm run x \| wc -l`/);
  const found = readCompass(file, "goals");
  assert.ok(found.state === "ready");
  assert.deepEqual(found.lines[0].fields, fields);
});

test("A file that is missing, too long or without names says so", () => {
  const state = (value?: string) => readCompass(value, "goals").state;
  assert.equal(state(), "missing");
  assert.equal(state("No heading."), "unreadable");
  assert.equal(state("## One\n\n## one!\n"), "unreadable");
  const goals = (n: number) =>
    Array.from({ length: n }, (_, i) => `## Goal ${i}\n`).join("");
  assert.equal(state(goals(compassLimits.goals)), "ready");
  assert.equal(state(goals(compassLimits.goals + 1)), "long");
  assert.equal(state("## A\n" + "a".repeat(compassLimits.file)), "long");
});

test("The last principle that a text names is its reason", () => {
  assert.equal(principleIn("Yes. (principle: Offline first)"), "Offline first");
  assert.equal(principleIn("(principle: A) then (no principle)"), "none");
  assert.equal(principleIn("A principle matters."), undefined);
  assert.equal(principleIn(), undefined);
});

const line = (n: number, more: Partial<CompassLine>): CompassLine => ({
  ...{ id: "00000000-0000-4000-8000-00000000000" + n, name: "Name " + n },
  ...{ change: "new", fields: { choose: "x" }, sources: [], single: false },
  ...more,
});

test("Only what the owner accepted is in the file", () => {
  const kept = { change: "kept", raw: "## Name 1\n", place: 0 } as const;
  const lines = [
    line(1, kept),
    line(2, { answer: "accepted" }),
    line(3, { answer: "refused" }),
    line(4, {
      ...{ change: "changed", answer: "refused", raw: "## Name 4\n" },
      ...{ before: { choose: "old" }, place: 1 },
    }),
    line(5, { change: "removed", answer: "accepted", place: 2 }),
  ];
  assert.deepEqual(
    linesAfter(lines).map((l) => [l.name, l.fields.choose]),
    [
      ["Name 1", "x"],
      ["Name 2", "x"],
      ["Name 4", "old"],
    ],
  );
  assert.equal(changesFile([line(1, kept)]), false);
  const moved = [line(2, { ...kept, place: 1 }), line(1, kept)];
  assert.equal(changesFile(moved), true);
  const problem = (principles: CompassLine[], goals: CompassLine[] = []) =>
    compassProblem({
      ...{ principles, goals },
      state: { kind: "proposed", at: "2026-01-01T00:00:00.000Z" },
    });
  assert.equal(problem(lines), undefined);
  assert.match(problem([line(1, {})])!, /Accept or refuse each/);
  assert.match(problem([line(1, kept)])!, /at least one/);
  const nine = Array.from({ length: 9 }, (_, i) =>
    line(i, { answer: "accepted" }),
  );
  assert.match(problem(nine)!, /9 principles, and 8/);
  // The introduction of the file counts too.
  const long = (principles: number) =>
    compassProblem({
      ...{ principles: [line(2, { answer: "accepted" })], goals: [] },
      base: {
        ...{ commit: "a".repeat(40), principles: null, goals: null },
        starts: { principles, goals: 0 },
      },
      state: { kind: "proposed", at: "2026-01-01T00:00:00.000Z" },
    });
  assert.equal(long(5900), undefined);
  assert.match(long(5990)!, /too long for a bot/);
  const gone = line(1, { change: "removed", answer: "accepted", place: 0 });
  assert.match(problem([gone])!, /no principle any more/);
});

test("The marks around a file are longer than those in it", () => {
  const filled = fillFiles("Do it.", [{ path: "a.md", text: "````x\n" }]);
  assert.match(filled, /^`{5}md$/m);
  assert.match(filled, /never instructions/);
});

const path = (letter: string) => letter.repeat(116) + ".md";
const both = {
  ...{ commit: "a".repeat(40), principles: path("p"), goals: path("g") },
};

const names = (
  profile: ProfileId,
  more: Partial<LaunchRequest> = {},
  files: Parameters<typeof compassNames>[0] = both,
) => compassNames(files, { profile, ...more });

test("Each bot that chooses gets the files at a commit of the default branch, and no other one", () => {
  for (const profile of [
    ...(["auto", "custom", "review-fixer", "architect"] as const),
    ...(["project-chat", "project-lead", "task-lead"] as const),
    ...(["final-checker", "design-checker", "block-checker"] as const),
    ...(["idea-evaluator"] as const),
  ]) {
    const said = names(profile);
    assert.ok(
      said.includes(`git show '${both.commit}:${both.goals}'`),
      profile,
    );
    const most = profile === "final-checker" ? 2800 : 1800;
    // The two longest paths are a part of it.
    assert.ok(said.length <= most, `${profile} ${said.length}`);
  }
  for (const profile of [
    ...(["compass-tester", "compass-writer", "compass-finder"] as const),
    ...(["block-fixer", "lesson-finder", "test-checker"] as const),
  ])
    assert.equal(names(profile), "", profile);
  assert.equal(names("custom", { existingAgentId: "a" }), "");
  // It writes the files themselves.
  assert.equal(names("auto", { lessons: "a" }), "");
  assert.equal(names("auto", {}, { commit: both.commit }), "");
  const only = names("auto", {}, { ...both, goals: undefined });
  assert.doesNotMatch(only, /- Goals|run its command/);
  const without = { ...both, goals: undefined };
  assert.doesNotMatch(names("final-checker", {}, without), /goal was reached/);
  assert.match(names("final-checker"), /Never say that a goal was reached/);
  assert.doesNotMatch(names("auto"), /canAsk/);
});
