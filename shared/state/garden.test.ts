import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gardenItem } from "../../shared/garden.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  gardenHolds,
  gardenLineOf,
  gardenQueue,
  withGarden,
  workOn,
} from "./garden.ts";
import { key as keyOf } from "./work.ts";

const at = "2026-01-02T10:00:00.000Z";
const project = {
  ...{ id: "songs", sourceId: "songs", repository: "example/songs" },
} as DuckyProject;
const gardener = { id: "bot", sourceId: "songs", kind: "gardener" };

type State = Record<string, unknown> & { kind: string };

const cleanup = (id: string, state: State = { kind: "proposed", at }) => ({
  ...{ id, projectId: "songs", look: "look", createdAt: at, state },
  ...{ kind: "duplicate", title: "Sample " + id, what: "Do it.", places: [] },
  rule: { how: "check", text: "One place.", file: "check.mjs" },
});

const known = (
  garden: { cleanups?: unknown[]; look?: State; after?: number },
  more: Partial<Snapshot> = {},
) => {
  const { after, cleanups = [], look } = garden;
  return {
    ...{ agents: [], tasks: [], prs: [], errors: {}, assignments: [] },
    ...{ projects: [project], bots: [gardener] },
    garden: {
      cleanups,
      looks: look
        ? [{ id: "look", projectId: "songs", createdAt: at, state: look }]
        : [],
      starts: after ? [{ projectId: "songs", after }] : [],
    },
    ...more,
  } as unknown as Snapshot;
};

const run = (state: State, more = {}) => ({
  workflows: {
    saved: [],
    runs: [{ id: "launch", projectId: "songs", steps: [], state, ...more }],
  } as unknown as Snapshot["workflows"],
});

const applied = cleanup("a", { kind: "applied", at, launch: "launch" });

test("the closed line says how far the cleanups are", () => {
  const says = (...of: Parameters<typeof known>) => {
    const { mark, says } = gardenLineOf(project, known(...of));
    return [mark, says];
  };
  assert.deepEqual(says({}), ["off", "When you ask"]);
  assert.deepEqual(says({ after: 20 }), ["on", "After 20 merges"]);
  assert.deepEqual(says({}, { bots: [] }), ["off", "Nobody"]);
  assert.deepEqual(says({ look: { kind: "waiting" } }), [
    ...["on", "Waits to start"],
  ]);
  assert.deepEqual(says({ look: { kind: "working" } }), [
    ...["on", "The Gardener looks"],
  ]);
  assert.deepEqual(says({ look: { kind: "stopped", at, reason: "Sample" } }), [
    ...["you", "Stopped"],
  ]);
  const refused = cleanup("b", { kind: "closed", at });
  assert.deepEqual(says({ cleanups: [cleanup("a"), refused] }), [
    ...["you", "1 to decide"],
  ]);
  const works = run({ kind: "waiting", step: "code" });
  assert.deepEqual(says({ cleanups: [applied] }, works), [
    ...["on", "An agent does a cleanup"],
  ]);
  const ended = run({ kind: "stopped", step: "code", at, reason: "Sample" });
  assert.deepEqual(says({ cleanups: [applied] }, ended), [
    ...["you", "Not in the project yet"],
  ]);
});

test("Needs you has one line for each project, with what waits", () => {
  const reasons = (...of: Parameters<typeof known>) =>
    gardenQueue(known(...of)).map((x) => [keyOf(x.entry), x.reason]);
  const key = gardenItem("songs");
  assert.deepEqual(reasons({ cleanups: [cleanup("a"), cleanup("b")] }), [
    [key, "2 cleanups to decide"],
  ]);
  assert.deepEqual(reasons({ cleanups: [cleanup("a")] }), [
    [key, "1 cleanup to decide"],
  ]);
  const stopped = { kind: "stopped", at, reason: "Sample" };
  assert.deepEqual(reasons({ look: stopped }), [[key, "The look stopped"]]);
  assert.deepEqual(reasons({ look: { kind: "empty", at } }), []);
  assert.deepEqual(reasons({ cleanups: [applied] }), []);
});

test("no other look can hide what the owner has to decide or an accepted cleanup", () => {
  const holds = (...of: Parameters<typeof known>) =>
    gardenHolds(project, known(...of)) ?? "";
  assert.equal(holds({}), "");
  assert.match(holds({}, { bots: [] }), /Gardener/);
  assert.match(holds({ look: { kind: "working" } }), /already looks/);
  assert.match(holds({ cleanups: [cleanup("a")] }), /^Decide/);
  assert.match(
    holds({ cleanups: [applied] }, run({ kind: "waiting", step: "code" })),
    /still does/,
  );
  const ended = { kind: "stopped", step: "code", at, reason: "Sample" };
  assert.match(holds({ cleanups: [applied] }, run(ended)), /leave it first/);
  const pull = { pull: { number: 7, url: "sample" } };
  assert.equal(holds({ cleanups: [applied] }, run(ended, pull)), "");
});

test("a decision shows at once, and can be taken back", () => {
  const refuse = (refused: boolean) =>
    ({ type: "refuse", id: "a", refused }) as const;
  const before = known({ cleanups: [cleanup("a"), cleanup("b")] });
  const after = withGarden(before, refuse(true));
  assert.deepEqual(
    after.garden!.cleanups.map((c) => c.state.kind),
    ["closed", "proposed"],
  );
  const back = withGarden(after, refuse(false)).garden!.cleanups[0];
  assert.deepEqual([back.state.kind, back.refused], ["proposed", undefined]);
  const start = (after: number | null) =>
    withGarden(known({ after: 20 }), {
      ...{ type: "starts", projectId: "songs", after },
    }).garden!.starts;
  assert.deepEqual(start(50), [{ projectId: "songs", after: 50 }]);
  assert.deepEqual(start(null), []);
});

test("the open work beside a cleanup changes one of its files", () => {
  const work = [
    { branch: "one", files: ["src/a.ts", "src/c.ts"] },
    { branch: "two", files: ["src/b.ts"] },
  ];
  const places = [{ file: "src/a.ts", line: 3 }, { file: "src/d.ts" }];
  assert.deepEqual(
    workOn({ places }, { work }).map((w) => w.branch),
    ["one"],
  );
});
