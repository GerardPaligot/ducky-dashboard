import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { projectHash } from "../shared/page-address.ts";
import { stable } from "../shared/team.ts";
import {
  createConfirmations,
  define,
  defineShared,
  type Action,
  type Draft,
} from "./confirmations.ts";
import { type Context } from "./context.ts";
import { NotConfirmed } from "./orchestrators/guarded.ts";
import { FromOutside, NotStarted, Refusal } from "./refusal.ts";
import { ok, refuse, type Answer, type Call, type Route } from "./route.ts";
import { codeTime, type Confirmation } from "./storage/confirmations.ts";
import { type Stores } from "./storage/index.ts";

const projectId = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const path = "/api/sample";
const link = "http://ducky.test/#there";

// The store without its database.
function memory(): Stores["confirmations"] {
  const all = new Map<string, Confirmation>();
  const at = (now: number) => new Date(now).toISOString();
  const change = (code: string, more: Partial<Confirmation>) =>
    all.set(code, { ...all.get(code)!, ...more });
  return {
    add: (one) => void all.set(one.code, one),
    get: (code) => all.get(code),
    take(code, now = 0) {
      if (all.get(code)?.state !== "shown") return false;
      change(code, { state: "taken", takenAt: at(now) });
      return true;
    },
    end(code, end, now = 0) {
      const { prompts: _, ...shown } = all.get(code)!.shown;
      change(code, { ...end, shown, request: undefined, endedAt: at(now) });
    },
    recent: ({ action, input, projectId }, now = 0) =>
      [...all.values()].findLast(
        (c) =>
          c.action === action &&
          c.projectId === projectId &&
          stable(c.input) === stable(input) &&
          !!c.takenAt &&
          now - Date.parse(c.takenAt) < codeTime,
      ),
    takenSince: (target, since) =>
      [...all.values()].some(
        (c) => c.target === target && !!c.takenAt && c.takenAt > since,
      ),
    clean() {},
    close() {},
  };
}

const call = { query: new URLSearchParams(), remember() {} } as unknown as Call;

// An invented action, whose route answers what the test wants.
function world({
  answer = () => ok(),
  ...more
}: {
  answer?: () => Answer | Promise<Answer>;
} & Partial<Pick<Action, "happened" | "needsCode" | "result">> = {}) {
  const now = { time: Date.parse("2026-01-02T10:00:00Z") };
  const asked: unknown[] = [];
  const changes: unknown[] = [];
  const fact = { head: "one", fails: undefined as Error | undefined };
  const store = memory();
  const confirmations = createConfirmations(store, () => now.time);
  const action = define<{ text: string }>({
    ...{ name: "sample", command: "sample", about: "", values: ["text"] },
    ...{ needsCode: true, path },
    input: z.strictObject({ text: z.string() }),
    async draft(_, __, { text }, id): Promise<Draft> {
      if (fact.fails) throw fact.fails;
      return {
        ...{ path, target: "pull 1", done: "It is done." },
        request: { id: id("launch"), text },
        seen: { head: fact.head },
        shown: {
          ...{ title: "It does this.", lines: [], warnings: [] },
          prompts: [{ name: "Start", text: "Invented." }],
        },
      };
    },
    ...more,
  });
  const route: Route = {
    ...{ method: "POST", path },
    answer({ value }) {
      asked.push(value);
      return answer();
    },
  };
  const ducky = {
    projects: { list: () => [{ id: projectId }, { id: other }] },
    address: () => "http://ducky.test",
    touchOf: () => "touched",
    changed: (what: unknown) => changes.push(what),
  } as unknown as Context;
  confirmations.open(ducky, [action, { ...action, name: "twin" }], [route]);
  const ask = { action: "sample", projectId, input: { text: "Hello" } };
  async function code(more: Partial<typeof ask> = {}) {
    const shown = await confirmations.propose({ ...ask, ...more });
    assert.ok(shown.state === "shown", JSON.stringify(shown));
    return shown.code;
  }
  return {
    ...{ ask, asked, changes, code, confirmations, fact, now, store },
    confirm: (code: string, more: Partial<typeof ask> = {}) =>
      confirmations.confirm({ ...ask, ...more, code }, call),
  };
}

const nothing = "Nothing was done. Run the command again without the code.";

test("A code does what was shown once, and then gives its result again", async () => {
  const { asked, changes, code, confirm, store } = world({
    result: () => ({ agent: "one" }),
  });
  const given = await code();
  assert.deepEqual(asked, []);
  assert.match(given, /^[2-9A-HJKMNP-TV-Z]{8}$/);
  assert.ok(store.get(given)?.shown.prompts);
  const first = await confirm(given.toLowerCase());
  const { launch } = store.get(given)!.ids;
  assert.deepEqual(first, {
    ...{ state: "done", says: "It is done." },
    ids: { agent: "one" },
  });
  assert.deepEqual(asked, [{ id: launch, text: "Hello" }]);
  assert.deepEqual(changes, ["touched"]);
  assert.deepEqual(await confirm(given), first);
  assert.equal(asked.length, 1);
  // A prompt can have a text of the task.
  const { request, shown } = store.get(given)!;
  assert.deepEqual([request, shown.prompts], [undefined, undefined]);
});

test("A code counts only for its action, its project and its values", async () => {
  const { asked, code, confirm } = world();
  const given = await code();
  const answers = [
    await confirm("22222222"),
    await confirm(given, { action: "twin" }),
    await confirm(given, { projectId: other }),
    await confirm(given, { input: { text: "Other" } }),
  ];
  for (const answer of answers)
    assert.deepEqual(answer, {
      state: "refused",
      says: "This code is not for this command. Run the command again without the code.",
    });
  assert.deepEqual(asked, []);
  assert.equal((await confirm(given)).state, "done");
});

test("An old code and a changed fact give a new code and do nothing", async () => {
  const { asked, code, confirm, fact, now } = world();
  const old = await code();
  now.time += codeTime;
  const next = await confirm(old);
  assert.ok(next.state === "changed");
  assert.notEqual(next.code, old);
  fact.head = "two";
  const last = await confirm(next.code);
  assert.ok(last.state === "changed");
  assert.deepEqual(asked, []);
  assert.equal((await confirm(last.code)).state, "done");
});

test("A second code of the same target does not count once the first one did", async () => {
  const { asked, code, confirm, confirmations, ask, now } = world();
  const [first, second] = [await code(), await code({ action: "twin" })];
  now.time += 1000;
  await confirm(first);
  const answer = await confirm(second, { action: "twin" });
  assert.equal(answer.state, "changed");
  assert.equal(asked.length, 1);
  const again = await confirmations.propose(ask);
  assert.ok(again.state === "shown");
  assert.equal(again.before, "It is done.");
});

test("Two confirmations at once do it once", async () => {
  const { asked, code, confirm } = world();
  const given = await code();
  const [one, two] = await Promise.all([confirm(given), confirm(given)]);
  assert.equal(one.state, "done");
  assert.deepEqual(two, one);
  assert.equal(asked.length, 1);
});

test("A draft that fails does not use the code", async () => {
  const { asked, ask, code, confirm, confirmations, fact } = world();
  const given = await code();
  for (const [error, says] of [
    [new Refusal(502, "It cannot be read."), "It cannot be read."],
    [Error("a secret"), /^Ducky could not read everything/],
  ] as const) {
    fact.fails = error;
    for (const answer of [
      await confirm(given),
      await confirmations.propose(ask),
    ]) {
      assert.ok(answer.state === "refused");
      if (typeof says === "string") assert.equal(answer.says, says);
      else assert.match(answer.says, says);
    }
  }
  fact.fails = new FromOutside("Somebody else wrote it.", link);
  const page = { state: "page", says: "Somebody else wrote it.", link };
  assert.deepEqual(await confirmations.propose(ask), page);
  fact.fails = undefined;
  assert.equal((await confirm(given)).state, "done");
  const next = await code();
  fact.fails = new FromOutside("Somebody else wrote it.", link);
  assert.deepEqual(await confirm(next), page);
  // Only the page can go on, also when this is over.
  fact.fails = undefined;
  assert.deepEqual(await confirm(next), page);
  assert.equal(asked.length, 1);
});

test("The owner reads how the route ended, also with the same code again", async () => {
  const fails = (error: Error) => () => {
    throw error;
  };
  const launch = (status: string) => () => ok({ assignment: { status } });
  const cases: [() => Answer, object][] = [
    [launch("started"), { state: "done" }],
    [
      launch("failed"),
      {
        state: "refused",
        says: "The agent did not start. Try again.",
      },
    ],
    [
      () => refuse(409, "It changed."),
      { state: "refused", says: "It changed." },
    ],
    [
      fails(new Refusal(409, "It is closed.")),
      { state: "refused", says: "It is closed." },
    ],
    [
      fails(new NotStarted("The folder is not clean.")),
      { state: "refused", says: "The folder is not clean." },
    ],
    [
      fails(new FromOutside("Somebody else wrote it.", link)),
      { state: "page", says: "Somebody else wrote it.", link },
    ],
    [
      fails(new NotConfirmed("example/app#1", "Read it first.")),
      // The command adds the address of Ducky.
      {
        ...{ state: "page", says: "Read it first." },
        link: projectHash(projectId, { taskId: "example/app#1" }),
      },
    ],
    [
      () => refuse(502, "No answer."),
      { state: "refused", says: "No answer. " + nothing },
    ],
    [
      fails(new Refusal(502, "No answer.")),
      { state: "refused", says: "No answer. " + nothing },
    ],
    // A team that changed meanwhile is not an error for the page, which shows it again.
    [
      () => ok({ confirm: { projects: [] } }),
      {
        state: "refused",
        says: "Something changed meanwhile, so nothing was done. Run the command again without the code.",
      },
    ],
    // Its message can have anything.
    [fails(Error("a secret")), { state: "refused", says: nothing }],
    [launch("uncertain"), { state: "refused", says: nothing }],
  ];
  for (const [answer, expected] of cases) {
    const { asked, code, confirm } = world({
      answer,
      happened: async () => "nothing",
    });
    const given = await code();
    const first = await confirm(given);
    assert.partialDeepStrictEqual(first, expected);
    assert.deepEqual(await confirm(given), first);
    assert.equal(asked.length, 1);
  }
});

test("A lost answer is looked up, and never done again", async () => {
  let found: "done" | "nothing" | undefined;
  const { asked, code, confirm } = world({
    answer: () => refuse(504, "No answer."),
    happened: async () => found,
  });
  const given = await code();
  const unsure = await confirm(given);
  assert.partialDeepStrictEqual(unsure, {
    state: "unknown",
    says: "No answer. Nobody knows yet if it worked. Run the same command again to look.",
  });
  assert.deepEqual(await confirm(given), unsure);
  found = "done";
  assert.partialDeepStrictEqual(await confirm(given), {
    state: "done",
    says: "It is done.",
  });
  found = "nothing";
  assert.equal((await confirm(given)).state, "done");
  assert.equal(asked.length, 1);
});

test("An action without a code runs at once, and one with a code never does", async () => {
  const { ask, asked, confirmations } = world({ needsCode: false });
  assert.partialDeepStrictEqual(await confirmations.runNow(ask, call), {
    state: "done",
    says: "It is done.",
  });
  assert.equal((await confirmations.propose(ask)).state, "refused");
  assert.equal(asked.length, 1);
  const strict = world();
  await assert.rejects(strict.confirmations.runNow(strict.ask, call), {
    status: 409,
  });
  assert.deepEqual(strict.asked, []);
});

test("Only a known action, project and value make a code", async () => {
  const { ask, asked, confirmations } = world();
  for (const wrong of [
    { action: "missing" },
    { projectId: crypto.randomUUID() },
    { input: { text: 1 } },
    { input: { text: "Hello", more: true } },
  ])
    assert.equal(
      (await confirmations.propose({ ...ask, ...wrong })).state,
      "refused",
    );
  assert.deepEqual(asked, []);
});

// The same invented action for each place, with a code only for the text "much".
function shared(place: "project" | "team" | "ducky", needsCode = false) {
  const w = world();
  const seen: (string | undefined)[] = [];
  const [first] = w.confirmations.list();
  const action = defineShared<{ text: string }>({
    ...({ ...first, needsCode, place } as Parameters<typeof defineShared>[0]),
    input: z.strictObject({ text: z.string() }),
    async draft(ducky, project, input, id) {
      seen.push(project?.id);
      const made = (await first.draft(ducky, project, input, id)) as Draft;
      return input.text === "much" ? { ...made, asks: true } : made;
    },
    once: () => ({ text: "the key" }),
  });
  const route: Route = { method: "POST", path, answer: () => ok() };
  const ducky = {
    projects: { list: () => [{ id: projectId }] },
    touchOf: () => "touched",
    changed() {},
  } as unknown as Context;
  w.confirmations.open(ducky, [action], [route]);
  const ask = (text: string, project?: string) => ({
    ...{ action: "sample", input: { text } },
    ...(project && { projectId: project }),
  });
  return { ...w, ask, seen };
}

test("An action takes a project only where it has a place for one", async () => {
  for (const [place, withOne, without] of [
    ["project", "done", "refused"],
    ["team", "done", "done"],
    ["ducky", "refused", "done"],
  ] as const) {
    const { ask, confirmations, seen } = shared(place);
    const state = async (project?: string) =>
      (await confirmations.runNow(ask("a", project), call)).state;
    assert.equal(await state(projectId), withOne, place);
    assert.equal(await state(), without, place);
    assert.equal(await state(crypto.randomUUID()), "refused", place);
    assert.deepEqual(
      seen,
      [projectId, undefined].filter((_, i) => [withOne, without][i] === "done"),
    );
  }
});

test("A code without a project counts only without one", async () => {
  const { ask, confirmations, store } = shared("team", true);
  const shown = await confirmations.propose(ask("a"));
  assert.ok(shown.state === "shown");
  const { code } = shown;
  assert.equal(store.get(code)?.projectId, "ducky");
  const other = { ...ask("a", projectId), code };
  assert.equal((await confirmations.confirm(other, call)).state, "refused");
  const same = { ...ask("a"), code };
  const done = await confirmations.confirm(same, call);
  // Only the first answer has it, and nothing keeps it.
  assert.partialDeepStrictEqual(done, {
    ...{ state: "done", once: { text: "the key" } },
  });
  assert.ok(!JSON.stringify(store.get(code)).includes("the key"));
  const again = await confirmations.confirm(same, call);
  assert.ok(again.state === "done" && !again.once);
});

test("An action without a code can ask for one, for some values", async () => {
  const { ask, confirmations, fact } = shared("ducky");
  assert.equal((await confirmations.runNow(ask("a"), call)).state, "done");
  const asked = await confirmations.runNow(ask("much"), call);
  assert.ok(asked.state === "shown");
  fact.head = "two";
  const late = { ...ask("much"), code: asked.code };
  const changed = await confirmations.confirm(late, call);
  assert.ok(changed.state === "changed");
  const now = { ...ask("much"), code: changed.code };
  assert.equal((await confirmations.confirm(now, call)).state, "done");
});
