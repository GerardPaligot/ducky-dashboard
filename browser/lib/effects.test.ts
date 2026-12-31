import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  done,
  id,
  named,
  site,
  two,
  work,
} from "../../shared/follow.fixture.ts";
import { firstStart } from "../../shared/follow-start.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Run } from "../../shared/schema/workflows.ts";
import { splits } from "../demo/data/splits.ts";
import { showRun } from "../../shared/workflows-runs.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { changesOf, whoMerges } = await import("./effects.ts");

const launch = (botId: string): LaunchRequest & { prompt: string } => ({
  ...{ requestId: id(90), projectId: id(91), profile: "auto" },
  ...{ orchestrator: "paseo", provider: "codex" },
  ...{ bot: { id: botId, instructions: "" }, instructions: "", prompt: "Work" },
});

const finalBy = (botId: string) => ({
  final: { check: launch(botId), author: launch(botId) },
});

// Site goes to Client work, and its Judge goes away.
function leaving(more: (judge: string, writer: string) => Partial<Snapshot>) {
  const places = two();
  const [judge, writer] = ["Judge", "Writer"].map(
    (name) => named(places, site, name).id,
  );
  const data = {
    ...{ agents: [], tasks: [], prs: [], errors: {}, csrf: "" },
    ...places,
    ...more(judge, writer),
  } as Snapshot;
  const { projects } = done(
    { type: "follow", team: work, projects: [firstStart(site, work, places)] },
    places,
  );
  return changesOf(projects[0], data)
    .filter((c) => c.warns)
    .map((c) => c.text)
    .filter((text) => text.includes("“Paint”"));
}

const plan = (request: Partial<Plan["request"]>): Partial<Snapshot> => ({
  plans: {
    paused: false,
    list: [
      {
        ...{ id: id(90), title: "Paint", awaited: "Another task" },
        ...{
          condition: { type: "pr", number: 31 },
          state: { kind: "waiting" },
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        request: { ...launch(id(92)), ...request },
      },
    ],
  },
});

const later =
  "The planned agent of “Paint” still starts it, with the settings that it has now.";

test("A bot that goes away names the planned agents that start it, also later", () => {
  assert.deepEqual(
    leaving((judge) => plan(launch(judge))),
    ["The planned agent of “Paint” keeps its settings."],
  );
  assert.deepEqual(
    leaving((judge, writer) =>
      plan({ ...launch(writer), workflow: finalBy(judge) }),
    ),
    [later],
  );
  assert.deepEqual(
    leaving((judge, writer) =>
      plan({ ...launch(writer), designer: launch(judge) }),
    ),
    [later],
  );
  assert.deepEqual(
    leaving((_, writer) => plan({ workflow: finalBy(writer) })),
    [],
  );
});

test("A bot that goes away names the sub tasks that it starts later", () => {
  const [, atWork] = splits;
  const having = (botId: string) => ({
    splits: [
      {
        ...{ ...atWork, title: "Paint" },
        parts: atWork.parts.map((p) => ({ ...p, botId })),
      },
    ],
  });
  assert.deepEqual(leaving(having), [
    "The split of “Paint” starts it later for “Share a folder”, with the settings that it has now.",
  ]);
  assert.deepEqual(
    leaving((_, writer) => having(writer)),
    [],
  );
});

test("A bot that goes away names the started tasks that keep it, also for a later step", () => {
  const run = (more: Partial<Run>) =>
    showRun({
      ...{ id: id(90), projectId: id(91), title: "Paint", next: {} },
      createdAt: "2026-01-01T00:00:00.000Z",
      state: { kind: "waiting", step: "code" },
      ...more,
    } as Run);
  const tasks = (more: (judge: string, writer: string) => Partial<Run>) =>
    leaving((judge, writer) => ({
      workflows: { saved: [], runs: [run(more(judge, writer))] },
    }));
  const kept = ["The task “Paint” started with it and keeps it."];
  assert.deepEqual(
    tasks((botId) => ({ botId })),
    kept,
  );
  assert.deepEqual(
    tasks((judge, botId) => ({ botId, next: finalBy(judge) })),
    kept,
  );
  assert.deepEqual(
    tasks((_, botId) => ({ botId, next: finalBy(botId) })),
    [],
  );
  const ready = { state: { kind: "ready" } } as Partial<Run>;
  assert.deepEqual(
    tasks((botId) => ({ botId, ...ready })),
    [],
  );
});

// The Chief of Staff merges in these projects.
function teamsWithMerger(...ids: string[]) {
  const places = two();
  places.workflows!.merging = ids.map((sourceId) => ({
    ...{ sourceId, by: "lead", guarded: [] },
  }));
  const data = { agents: [], tasks: [], prs: [], errors: {}, ...places };
  return { places, data: data as unknown as Snapshot };
}

test("The form says who merges in each project after the change", () => {
  const { places, data } = teamsWithMerger();
  assert.equal(whoMerges([site], places, data), "You merge.");
  const lead = teamsWithMerger(site);
  assert.equal(
    whoMerges([site], lead.places, lead.data),
    "Ducky merges after the final check.",
  );
  assert.equal(
    whoMerges([site, "/ducky-test/app"], lead.places, lead.data),
    `You merge, but in ${site} Ducky merges after the final check.`,
  );
  // Without a final check, the Chief of Staff cannot merge.
  const none = done(
    {
      ...{ type: "follow", team: work },
      projects: [firstStart(site, work, lead.places)],
    },
    lead.places,
  ).after;
  assert.equal(whoMerges([site], none, lead.data), "You merge.");
});
