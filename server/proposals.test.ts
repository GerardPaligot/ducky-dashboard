import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { learnerOf } from "../shared/lessons.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type ProposalState } from "../shared/schema/proposals.ts";
import { garden } from "./compass.fixture.ts";
import { createContext } from "./context.ts";
import { createProposals, now } from "./proposals.ts";

type Refused = { id: string; projectId: string };

// Another kind than the rules and the principles.
type Wish = {
  id: string;
  projectId: string;
  createdAt: string;
  wants: string[];
  state: ProposalState<Refused>;
};

async function wishes(t: TestContext) {
  const g = await garden(t);
  const ducky = createContext(g.services, undefined, () => "http://ducky");
  t.after(() => ducky.close());
  const all = new Map<string, Wish>();
  const refused = new Map<string, Refused>();
  const refusals = ({ projectId, wants }: Wish) =>
    wants.map((want) => ({ id: want, projectId }));
  const engine = createProposals<Wish, Refused>(
    {
      ...{ services: g.services, stores: ducky, directory: ducky.directory },
      turnOf: ducky.workflowEngine.turnOf,
      projectSnapshot: ducky.projectSnapshot,
      address: () => "http://ducky",
    },
    {
      ...{ name: "wishes", use: "lesson-finder", botOf: learnerOf },
      store: {
        get: (id) => all.get(id),
        of: (projectId) =>
          [...all.values()].filter((w) => w.projectId === projectId).reverse(),
        add: (value) => void all.set(value.id, value),
        remove: (id) => void all.delete(id),
        change(id, from, value, { forget = [], refused: more = [] } = {}) {
          const known = all.get(id);
          if (!known || !from.includes(known.state.kind)) return false;
          all.set(id, { ...known, ...value });
          forget.forEach((f) => refused.delete(f));
          more.forEach((r) => refused.set(r.id, r));
          return true;
        },
        refusedOf: () => [...refused.values()],
      },
      fill: (prompt, address, key) => `${prompt}\nWishes ${address} ${key}`,
      decided: (value) => ({ refused: refusals(value), forget: [] }),
      undone: (value) => value.wants,
      parts: ({ wants }) => wants.map((id) => ({ id })),
      problem: (value) =>
        value?.state.kind === "proposed" ? undefined : "Not now.",
      written: () => ({ value: { rules: [] } as unknown as Lesson }),
      texts: {
        ...{ gone: "Gone.", works: "Works.", left: "Left." },
        ...{ unchecked: "Unchecked.", writing: "Writing." },
        ...{ changed: "Changed.", has: (pull) => `#${pull} has it.` },
      },
    },
  );
  const start = async (id: string = crypto.randomUUID()) => {
    const catalog = await ducky.directory();
    const found = engine.prepare(catalog, g.projectId);
    assert.ok("bot" in found && found.bot);
    const value: Wish = {
      ...{ id, projectId: g.projectId, createdAt: now(), wants: [] },
      state: { kind: "waiting" },
    };
    const { bot, project } = found;
    return {
      id,
      answer: await engine.begin(value, project, catalog, bot, {}),
    };
  };
  const keyOf = () =>
    /Wishes http:\/\/ducky (\S+)$/m.exec(g.state.started.at(-1)!.prompt)![1];
  return { ...{ all, ducky, engine, g, keyOf, refused, start } };
}

test("Another kind of proposals starts, and its key opens only its own work", async (t) => {
  const { all, engine, keyOf, start } = await wishes(t);
  const { answer, id } = await start();
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(all.get(id)!.state.kind, "working");
  assert.equal(engine.find(keyOf()), id);
  assert.equal(engine.find("another"), undefined);
  assert.equal((await engine.close(id)).status, 409);
});

test("A start that fails leaves nothing behind", async (t) => {
  const { all, g, start } = await wishes(t);
  g.state.accounts = false;
  const { answer } = await start();
  assert.notEqual(answer.status, 200);
  assert.equal(all.size, 0);
});

test("An agent that ends without an answer stops its proposal", async (t) => {
  const { all, ducky, engine, g, start } = await wishes(t);
  const { id } = await start();
  g.end(g.agent(id));
  g.pass(10);
  await engine.follow({ id }, await ducky.directory());
  assert.equal(all.get(id)!.state.kind, "stopped");
  assert.equal((await engine.close(id)).status, 200);
  assert.equal(all.get(id)!.state.kind, "closed");
});

test("Apply keeps the refusals, and gives them back when nothing started", async (t) => {
  const { all, engine, g, refused, start } = await wishes(t);
  const { id } = await start();
  g.end(g.agent(id));
  const wants = ["one", "two"];
  all.set(id, {
    ...{ ...all.get(id)!, wants },
    state: { kind: "proposed", at: now() },
  });
  const launch = crypto.randomUUID();
  const { gate, lesson } = engine.applying(id, launch);
  assert.equal(gate!(), undefined);
  const undo = lesson!.keep();
  assert.equal(all.get(id)!.state.kind, "applied");
  assert.equal(refused.size, 2);
  // The tool can ask a second time.
  assert.equal(gate!(), undefined);
  assert.equal(engine.applying(id, crypto.randomUUID()).gate!(), "Not now.");
  undo();
  assert.equal(all.get(id)!.state.kind, "proposed");
  assert.equal(refused.size, 0);
  all.set(id, { ...all.get(id)!, wants: ["one"] });
  assert.equal(gate!(), "Changed.");
  assert.equal((await engine.close(id)).status, 200);
  assert.deepEqual([...refused.keys()], ["one"]);
});
