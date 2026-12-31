import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../../testing/folder.ts";
import { type Aftermath } from "../sources/roles.ts";
import { openAftermath } from "./aftermath.ts";
import { openStores } from "./index.ts";

const app = "Example/App";
const at = (hour: number) =>
  new Date(Date.UTC(2026, 5, 20, hour)).toISOString();
const [a, b] = ["a".repeat(40), "1".repeat(40)];

const found = (more: Partial<Aftermath> = {}): Aftermath => ({
  ...{ merges: [], reverts: [], breaks: [], passed: [] },
  ...{ from: at(0), to: at(10) },
  ...more,
});

function open(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at(12)) });
  const path = join(folder("aftermath"), "db");
  const store = openAftermath(path);
  t.after(() => store.close());
  return { path, store };
}

const whole = {
  merges: [
    { number: 1, at: at(1) },
    { number: 12, at: at(2) },
  ],
  reverts: [
    { number: 1, at: at(1), pull: 12 },
    { number: 1, at: at(1), commit: b },
  ],
  breaks: [{ number: 12, at: at(2), commit: a }],
};

test("The same answer twice changes nothing", (t) => {
  const { store } = open(t);
  const all = () => [
    store.landed(app),
    store.problems(app),
    store.doubted(app),
    store.state(app),
  ];
  store.save(app, found(whole), at(10), "head");
  const before = all();
  assert.deepEqual(before, [
    new Map([
      [1, at(1)],
      [12, at(2)],
    ]),
    new Map<number, unknown>([
      [
        1,
        [
          { kind: "reverted", commit: b },
          { kind: "reverted", pull: 12 },
        ],
      ],
      [12, [{ kind: "broke", commit: a }]],
    ]),
    [a],
    {
      ...{ since: at(0), readTo: at(10), triedAt: at(10), head: "head" },
      ...{ failed: false, waiting: false },
    },
  ]);
  store.save(app.toLowerCase(), found(whole), at(10), "head");
  assert.deepEqual(all(), before);
});

test("A merge from before the first read is known by its problem", (t) => {
  const { store } = open(t);
  const early = { ...whole, merges: [{ number: 12, at: at(2) }] };
  store.save(app, found(early), at(10), "");
  assert.equal(store.landed(app).get(1), at(1));
});

test("Each repository has its own merges", (t) => {
  const { store } = open(t);
  store.save(app, found(whole), at(10), "");
  // One name begins with the other.
  store.save(app + "-two", found({ ...whole, from: at(5) }), at(10), "");
  assert.equal(store.landed(app).size, 2);
  store.save(app + "-two", found({ passed: [a] }), at(10), "");
  assert.deepEqual(store.doubted(app), [a]);
  assert.deepEqual(store.doubted(app + "-two"), []);
  assert.equal(store.state(app)!.since, at(0));
  assert.equal(store.state("example/other"), undefined);
});

test("A commit that passed loses its mark, and what followed is read again", (t) => {
  const { store } = open(t);
  store.save(app, found(whole), at(10), "");
  store.save(app, found({ from: at(9), to: at(11), passed: [a] }), at(11), "");
  assert.deepEqual([...store.problems(app).keys()], [1]);
  const { readTo, since, waiting } = store.state(app)!;
  assert.deepEqual([readTo, since, waiting], [at(2), at(0), true]);
});

test("A commit that passed stays the proof of what it took back", (t) => {
  const { store } = open(t);
  const reverts = [{ number: 1, at: at(1), commit: a }];
  store.save(app, found({ ...whole, reverts }), at(10), "");
  store.save(app, found({ passed: [a] }), at(11), "");
  assert.deepEqual(
    store.problems(app),
    new Map([[1, [{ kind: "reverted", commit: a }]]]),
  );
});

test("A commit is doubted for 30 days, and its mark stays", (t) => {
  const { store } = open(t);
  store.save(app, found(whole), at(10), "");
  t.mock.timers.tick(30 * 24 * 60 * 60_000);
  assert.deepEqual(store.doubted(app), []);
  assert.equal(store.problems(app).size, 2);
});

test("A gap between two reads moves the time since when nothing is missing", (t) => {
  const { store } = open(t);
  store.save(app, found(), at(10), "");
  store.save(app, found({ from: at(10), to: at(12) }), at(12), "");
  assert.equal(store.state(app)!.since, at(0));
  store.save(app, found({ from: at(13), to: at(14) }), at(14), "");
  assert.equal(store.state(app)!.since, at(13));
});

test("A failure keeps what was read, and a first one leaves nothing", (t) => {
  const { store } = open(t);
  store.fail(app, at(9), "x");
  assert.equal(store.state(app), undefined);
  store.save(app, found({ ...whole, to: at(8) }), at(10), "x");
  assert.equal(store.state(app)!.waiting, true);
  store.fail(app, at(11), "y");
  assert.deepEqual(store.state(app), {
    ...{ since: at(0), readTo: at(8), triedAt: at(11), head: "y" },
    ...{ failed: true, waiting: true },
  });
  assert.equal(store.problems(app).size, 2);
});

test("A database from before these tables opens, and keeps the rest", (t) => {
  const { path } = open(t);
  openStores(path).close();
  const db = new DatabaseSync(path);
  db.exec(`
    DROP TABLE landedPulls; DROP TABLE mergeProblems; DROP TABLE aftermathReads;
    DROP TABLE resultWorkCauses; UPDATE resultSince SET at='${at(3)}';
  `);
  db.close();
  const stores = openStores(path);
  assert.equal(stores.aftermath.state(app), undefined);
  assert.deepEqual(stores.results.workCauses("/app"), []);
  assert.equal(stores.results.since, at(3));
  stores.close();
});
