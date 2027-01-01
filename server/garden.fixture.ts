// A project with a Gardener. The examples are about an invented app for plants. `garden` in
// `compass.fixture.ts` is only the name of that app.
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { asCleanupLesson, gardenPath } from "../shared/garden.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type GardenRequest,
  type ShownGarden,
} from "../shared/schema/garden.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { garden } from "./compass.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { uuid, type world } from "./workflows.fixture.ts";

export const cleaner = uuid(45);

type Part = Record<string, unknown>;

export const places = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => ({ file: `src/leaf${from + i}.ts` }));

// How many files the default branch has for them.
const mostLeaves = 12;

export const cleanup = (title: string, more: Part = {}): Part => ({
  ...{ kind: "duplicate", title, wrong: "Three files water a plant." },
  ...{ what: "Keep one of them.", gain: "One place to change." },
  ...{ risk: "A plant gets no water.", places: places(3) },
  rule: {
    ...{ how: "check", text: "Only one file waters a plant." },
    file: "scripts/check.mjs",
  },
  ...more,
});

export const enforced = (title: string, more: Part = {}): Part => ({
  ...{ ...cleanup(title), kind: "enforced", rule: undefined },
  places: [{ file: "AGENTS.md", line: 3 }],
  enforced: { how: "type", name: "tsc", proof: "TS2322 in a copy." },
  ...more,
});

export async function gardener(
  t: TestContext,
  settings: Parameters<typeof world>[1] = {},
) {
  const g = await garden(t, settings);
  const bot: Bot = {
    ...{ id: cleaner, sourceId: g.root, name: "Moss", picture: "cat" },
    ...{ kind: "gardener", comments: false, instructions: "Be kind." },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  };
  await g.post("bots", { type: "save", bots: [bot] });
  g.files({
    "AGENTS.md": "Rules",
    ...Object.fromEntries(
      places(mostLeaves).map(({ file }) => [file, "leaf\n"]),
    ),
  });
  const pulls: { number: number; mergedAt: string }[] = [];
  g.services.readMergedTimes = async () => {
    if (g.state.githubDown) throw Error("private");
    return pulls.toReversed();
  };
  const { projectId } = g;
  const send = (request: GardenRequest) => g.post("garden", request);
  const agents = () =>
    g.state.started.filter((s) => s.prompt.includes(gardenPath));
  // What the page of the project shows, which has all of it.
  const shown = async () =>
    (await g.get("projects/" + projectId)).body.garden as ShownGarden;
  const c = Object.assign(g, {
    ...{ pulls, sendGarden: send, gardeners: agents, shown },
    merge(count: number) {
      for (let i = 0; i < count; i++) {
        g.pass(1);
        pulls.push({
          number: 101 + pulls.length,
          mergedAt: new Date().toISOString(),
        });
      }
    },
    look: () => send({ type: "look", projectId }),
    starts: (after: number | null) =>
      send({ type: "starts", projectId, after }),
    askGardener: (body?: object, n = -1) =>
      ask(g, body, keyOf(agents().at(n)!.prompt), gardenPath),
    last: async () => (await shown()).looks[0],
    // The Gardener finds this, and ends.
    async found(cleanups: Part[], more: object = {}) {
      const started = await c.look();
      assert.equal(started.status, 200, JSON.stringify(started.body));
      const { requestId } = agents().at(-1)!;
      const { body, status } = await c.askGardener({ cleanups, ...more });
      assert.equal(status, 200, JSON.stringify(body));
      g.end(g.agent(requestId));
      return (await shown()).cleanups;
    },
    async refusals(cleanups: Part[], more: object = {}) {
      const { body, status } = await c.askGardener({ cleanups, ...more });
      assert.equal(status, 400, JSON.stringify(body));
      return (body.problems as { at: string; problem: string }[]).map(
        (p) => `${p.at}: ${p.problem}`,
      );
    },
    // The project has its tasks in Asana, with this one. Its service can be down.
    inAsana(title: string) {
      const asana = { down: false };
      g.sql("UPDATE projects SET taskSource='asana:project:70'");
      g.services.readProjectSources = async () => ({
        ...{ prs: [], tasks: [{ id: "123", title, url: "" }] },
        errors: asana.down ? { asana: "Asana did not answer." } : {},
      });
      return asana;
    },
    // What the form sends for an accepted cleanup.
    async accepting(id: string, more: Partial<LaunchRequest> = {}) {
      const value = (await shown()).cleanups.find((x) => x.id === id)!;
      g.state.lessons = { list: [asCleanupLesson(value)], weekly: [] };
      return g.approved({
        ...{ taskId: undefined, lessons: id, cleanup: true, ...more },
      });
    },
  });
  return c;
}

export type Gardener = Awaited<ReturnType<typeof gardener>>;

export const observed = async (
  g: Pick<Gardener, "observe" | "pass">,
  minutes = 1,
) => {
  g.pass(minutes);
  await g.observe();
};
