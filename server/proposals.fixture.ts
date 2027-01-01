// An invented kind of proposals, for the tests of the engine and of its queue.
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { learnerOf } from "../shared/lessons.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type ProposalState } from "../shared/schema/proposals.ts";
import { garden } from "./compass.fixture.ts";
import { createContext } from "./context.ts";
import { createProposals, now } from "./proposals.ts";
import { createReading } from "./reading.ts";

export type Refused = { id: string; projectId: string };

// Another kind than the rules and the principles.
export type Wish = {
  id: string;
  projectId: string;
  createdAt: string;
  wants: string[];
  auto?: true;
  state: ProposalState<Refused>;
};

export async function wishes(
  t: TestContext,
  settings?: Parameters<typeof garden>[1],
) {
  const g = await garden(t, settings);
  const ducky = createContext(g.services, undefined, () => "http://ducky");
  t.after(() => ducky.close());
  const all = new Map<string, Wish>();
  const refused = new Map<string, Refused>();
  const refusals = ({ projectId, wants }: Wish) =>
    wants.map((want) => ({ id: want, projectId }));
  const deps = {
    ...{ services: g.services, stores: ducky, directory: ducky.directory },
    turnOf: ducky.workflowEngine.turnOf,
    projectSnapshot: ducky.projectSnapshot,
    address: () => "http://ducky",
    reading: createReading({
      ...{ services: g.services, stores: ducky, directory: ducky.everyTool },
    }),
  };
  const store = {
    get: (id: string) => all.get(id),
    of: (projectId: string) =>
      [...all.values()].filter((w) => w.projectId === projectId).reverse(),
    list: () => [...all.values()],
    add: (value: Wish) => void all.set(value.id, value),
    remove: (id: string) => void all.delete(id),
    change(
      id: string,
      from: ProposalState["kind"][],
      value: Partial<Omit<Wish, "id">>,
      {
        forget = [],
        refused: more = [],
      }: { forget?: string[]; refused?: Refused[] } = {},
    ) {
      const known = all.get(id);
      if (!known || !from.includes(known.state.kind)) return false;
      all.set(id, { ...known, ...value });
      forget.forEach((f) => refused.delete(f));
      more.forEach((r) => refused.set(r.id, r));
      return true;
    },
    refusedOf: () => [...refused.values()],
  };
  const engine = createProposals<Wish, Refused>(deps, {
    ...{ name: "wishes", use: "lesson-finder", botOf: learnerOf },
    store,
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
  });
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
  return { ...{ all, deps, ducky, engine, g, keyOf, refused, start, store } };
}
