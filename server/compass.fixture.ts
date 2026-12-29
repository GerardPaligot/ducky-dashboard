// A project with an Assistant, for the tests of its principles and goals. The examples are
// about an invented app for plants.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { compassAgentPath } from "../shared/compass.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Choice } from "../shared/schema/choices.ts";
import {
  type CompassRequest,
  type CompassView,
} from "../shared/schema/compass.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { asLesson } from "../shared/compass.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openChoices } from "./storage/choices.ts";
import { uuid, world } from "./workflows.fixture.ts";

export const principlesText = `# Principles

The higher one wins.

## Offline first
- When: a feature needs data
- Choose: data on the phone
- Over: a call to the server
- Cost: a bigger app
`;

export const goalsText = `# Goals

## Fast start
- For: the whole project
- Measure: the time to the first screen
- Command: \`npm run bench:start\`
- Today: 840 ms on 2026-12-01
- Target: 500 ms
- Must not get worse: the size of the app
`;

export const principle = (name: string, sources: object[], more = {}) => ({
  ...{ change: "new", name, sources, when: "a plant needs a photo" },
  ...{ choose: "one photo", over: "many photos", cost: `less detail ${name}` },
  ...more,
});

export const goal = (name: string, more: object = {}) => ({
  ...{ change: "new", name, for: "the list of plants", measure: "the size" },
  command: "npm run size",
  today: { number: 12, unit: "MB", printed: "size: 12 MB" },
  ...{ guard: "the start time", ...more },
});

type Seed = Partial<Choice> & { said: string };

export async function garden(
  t: TestContext,
  settings: Parameters<typeof world>[1] = {},
) {
  const w = await world(t, settings);
  const bot: Bot = {
    ...{ id: uuid(41), sourceId: w.root, name: "Fern", picture: "cat" },
    ...{ kind: "assistant", comments: false, instructions: "Be kind." },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  };
  await w.post("bots", { type: "save", bots: [bot] });
  const send = (request: CompassRequest) => w.post("compass", request);
  const projectId = w.project.id;
  const agents = () =>
    w.state.started.filter((s) => s.prompt.includes(compassAgentPath));
  const g = Object.assign(w, {
    ...{ projectId, sendCompass: send, compassAgents: agents },
    // The default branch gets these files.
    files(files: Record<string, string>) {
      for (const [path, text] of Object.entries(files)) {
        const full = join(w.github, path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
        memory.add(w.github, path);
      }
      memory.commit(w.github, "Files");
      memory.fetch(w.root);
    },
    // Decisions of the owner in finished work.
    decided(list: Seed[]) {
      const store = openChoices(w.dbPath);
      store.add(
        list.map(({ said, ...more }, i) => ({
          ...{ id: `check:${uuid(500 + i)}:x`, projectId, kind: "check" },
          ...{ at: new Date(Date.now() - 1000 + i).toISOString() },
          ...{ asked: `Question ${i}?`, said, click: false, ...more },
        })),
      );
      store.close();
    },
    view: async () =>
      (await w.get("compass?project=" + projectId)).body as CompassView,
    propose: () => send({ type: "propose", projectId }),
    askAs: (body?: object, n = -1) =>
      ask(w, body, keyOf(agents().at(n)!.prompt), compassAgentPath),
    async proposed(body: object) {
      const first = await send({ type: "propose", projectId });
      assert.equal(first.status, 200, JSON.stringify(first.body));
      const { requestId } = agents().at(-1)!;
      const answer = await g.askAs({
        ...{ principles: [], goals: [], questions: [], ...body },
      });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      w.end(w.agent(requestId));
      return (await g.view()).proposal!;
    },
    async problems(body: object) {
      const { status, body: said } = await g.askAs({
        ...{ principles: [], goals: [], questions: [], ...body },
      });
      assert.equal(status, 400, JSON.stringify(said));
      return (said.problems as { at: string; problem: string }[]).map(
        (p) => `${p.at}: ${p.problem}`,
      );
    },
    async decideAll(answer: "accepted" | "refused" = "accepted") {
      const { goals, id, principles } = (await g.view()).proposal!;
      for (const l of [...principles, ...goals])
        if (l.change !== "kept" && !l.answer) {
          const done = await send({ type: "decide", id, line: l.id, answer });
          assert.equal(done.status, 200, JSON.stringify(done.body));
        }
    },
    // What the form sends to write the accepted lines.
    async applying(more: Partial<LaunchRequest> = {}) {
      const { files, proposal } = await g.view();
      const paths = {
        principles: files.principles.path,
        goals: files.goals.path,
      };
      w.state.lessons = { list: [asLesson(proposal!, paths)] } as never;
      return w.approved({ taskId: undefined, lessons: proposal!.id, ...more });
    },
  });
  return g;
}

export type Garden = Awaited<ReturnType<typeof garden>>;

// This many decisions, each with its own words.
export const many = (count: number, more: Partial<Choice> = {}) =>
  Array.from({ length: count }, (_, i) => ({
    ...{ said: `Decision number ${i}.`, ...more },
  }));
