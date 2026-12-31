import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Disk, diskHere } from "../computers/disk.ts";
import { type AgentRecord } from "../orchestrators/index.ts";
import {
  openRecords,
  readState,
  type ReadState,
  type RecordMessage,
} from "../records.ts";
import {
  antigravityHome,
  conversation,
  message,
  type Request,
  start,
  usage,
} from "./antigravity.fixture.ts";
import { antigravity } from "./antigravity.ts";

const minute = 60_000;
const counts = { input: 100, thinking: 20, answer: 10, read: 40 };
// The real ones are long and random too, so they are in no other text.
const idOf = (name: string) => name && `request:${name};`;
const nameOf = (id: string) => id.slice(8, -1);
const request = (name: string, more: Partial<Request> = {}): Request => ({
  ...{ ...counts, id: idOf(name), ...more },
});

// Reads like Ducky does, with a clock of its own. `asked` has each question to a database.
function reading(f = antigravityHome()) {
  const notes: string[] = [];
  const asked: string[] = [];
  const states = new Map<string, ReadState>();
  const clock = { now: start + 60 * minute };
  const disk: Disk = {
    ...diskHere,
    rows(place, sql, values) {
      asked.push(sql);
      return diskHere.rows(place, sql, values);
    },
  };
  const open = () =>
    antigravity({ disk, note: (text) => notes.push(text) }, () => clock.now);
  let reader = open();
  return {
    ...{ asked, clock, f, notes, states },
    restart: () => void (reader = open()),
    async read(...wanted: string[]) {
      const messages: RecordMessage[] = [];
      asked.length = 0;
      const found = await reader.find([f.folder], wanted);
      for (const file of [...found.values()].flat())
        await reader.read(file, states.get(file.key), (part, state) => {
          assert.deepEqual(part.compactions, []);
          messages.push(...part.messages);
          // As the storage gives it back.
          states.set(
            file.key,
            readState.parse(JSON.parse(JSON.stringify(state))),
          );
        });
      return messages;
    },
  };
}

const ids = (messages: RecordMessage[]) => messages.map((m) => nameOf(m.id));
const steps = (asked: string[]) =>
  asked.filter((sql) => sql.includes("FROM steps")).length;

test("a conversation gives its numbers, its model and its time, and none of its text", async () => {
  const r = reading();
  r.f.write("one", (c) =>
    c
      .step(0, { type: 14 })
      .ask(1, request("a", { written: 5 }), { at: start + 1500 })
      .step(2, { type: 98, request: request("zero", { ...zero }) }),
  );
  const messages = await r.read("one");
  assert.deepEqual(messages, [
    {
      ...{ id: idOf("a"), inside: undefined, model: "gemini-4-neon" },
      ...{ at: "2026-12-20T10:00:01.500Z", input: 100, output: 30 },
      ...{ cacheRead: 40, cacheWrite: 5, cacheWriteLong: 0 },
    },
  ]);
  assert.deepEqual(r.states.get("one"), {
    ...{ offset: 3, last: { step: 1, id: idOf("a") } },
    models: { 7: "gemini-4-neon" },
  });
  assert.doesNotMatch(
    JSON.stringify([messages, [...r.states], r.notes]),
    /secret/,
  );
});
const zero = { input: 0, thinking: 0, answer: 0, read: 0 };

test("a conversation that grows counts only what is new, also after a restart", async () => {
  const r = reading();
  r.f.write("one", (c) => c.ask(0, request("a")).ask(1, request("b")));
  assert.deepEqual(ids(await r.read("one")), ["a", "b"]);
  assert.deepEqual(await r.read("one"), []);
  r.f.write("one", (c) => c.step(2, { type: 5 }).ask(3, request("c")));
  r.restart();
  assert.deepEqual(ids(await r.read("one")), ["c"]);
  // More than one page.
  r.f.write("one", (c) => {
    c.db.exec("BEGIN");
    for (let i = 4; i < 1100; i++) c.step(i, { type: 5 });
    c.ask(1100, request("d")).db.exec("COMMIT");
  });
  assert.deepEqual(ids(await r.read("one")), ["d"]);
  assert.equal(r.states.get("one")!.offset, 1101);
});

test("a step that ends after a later one is counted", async () => {
  const r = reading();
  r.f.write("one", (c) =>
    c.ask(0, request("a")).step(1, { status: 2 }).ask(2, request("c")),
  );
  assert.deepEqual(ids(await r.read("one")), ["a", "c"]);
  assert.equal(r.states.get("one")!.offset, 1);
  r.f.write("one", (c) => c.ask(1, request("b")));
  assert.ok(ids(await r.read("one")).includes("b"));
  assert.equal(r.states.get("one")!.offset, 3);
});

test("a conversation that went back to an earlier step is read again", async () => {
  const r = reading();
  r.f.write("one", (c) =>
    c.ask(0, request("a")).ask(1, request("b")).step(2, { type: 5 }),
  );
  await r.read("one");
  // Another request has the place of the last one.
  r.f.write("one", (c) => c.ask(1, request("c")));
  assert.deepEqual(ids(await r.read("one")), ["a", "c"]);
  // The last one is there, and a step after it is now a request.
  r.f.write("one", (c) => c.ask(2, request("d")));
  assert.deepEqual(ids(await r.read("one")), ["d"]);
  // Its place is empty.
  r.f.write("one", (c) => c.db.exec("DELETE FROM steps WHERE idx>0"));
  assert.deepEqual(ids(await r.read("one")), ["a"]);
  assert.equal(r.states.get("one")!.offset, 1);
});

test("the agents inside a conversation count once, without what they copied", async () => {
  const r = reading();
  r.f.write("root", (c) => c.ask(0, request("a")));
  r.f.write("child", (c) =>
    c.copiedUntil(1).ask(0, request("copy")).ask(1, request("b")),
  );
  for (const id of ["grandchild", "battle", "other"])
    r.f.write(id, (c) => c.ask(0, request("of " + id)));
  r.f
    .summaries(
      { id: "root", parent: "grandchild" },
      { id: "child", spawner: "root", parent: "other" },
      { id: "grandchild", parent: "child" },
      { id: "battle", spawner: "root", battle: "x" },
      { id: "gone", spawner: "root" },
      { id: "other" },
    )
    .close();
  const messages = await r.read("root");
  assert.deepEqual(
    messages.map((m) => [m.inside, nameOf(m.id)]),
    [
      [undefined, "a"],
      ["child", "b"],
      ["grandchild", "of grandchild"],
    ],
  );
});

test("each attempt of a request that was sent again counts once", async () => {
  const r = reading();
  const [first, second] = [
    request("a", { input: 300 }),
    request("b", { input: 200, thinking: 1 }),
  ];
  r.f.write("one", (c) =>
    c
      .step(0, { request: first })
      .step(1, { type: 17 })
      .step(2, { request: second })
      .row(0, [first, second]),
  );
  const messages = await r.read("one");
  assert.deepEqual(
    messages.map((m) => [nameOf(m.id), m.input, m.output]),
    [
      ["a", 300, 30],
      ["b", 200, 11],
    ],
  );
  assert.equal(Math.max(...messages.map((m) => m.input + m.cacheRead)), 340);
});

const line = (version: string) =>
  `Ducky does not know the format of the records of Antigravity ${version}.`;

const time = (at: number) =>
  [1, [[1, at / 1000]]] as [number, [number, number][]];
const wrongSteps: Record<
  string,
  Parameters<ReturnType<typeof conversation>["step"]>[1]
> = {
  "a blob that is cut": {
    type: 5,
    metadata: message([[3, "secret"]]).subarray(0, -1),
  },
  "a group, which nothing writes any more": {
    type: 5,
    metadata: Buffer.from([0x0b]),
  },
  "a number that does not end": { type: 5, metadata: Buffer.from([8, 0xff]) },
  "a text in place of the numbers": {
    metadata: message([time(start), [9, 5]]),
  },
  "a number in place of an ID": {
    metadata: message([
      time(start),
      [9, [...usage(request("")).filter(([f]) => f !== 11), [11, 5]]],
    ]),
  },
  "a text in place of a number": {
    metadata: message([time(start), [9, [...usage(request("x")), [2, "9"]]]]),
  },
  "a total that is not that of its parts": {
    request: request("x", { output: 31 }),
  },
  "no ID": { request: request("") },
  "no number of the model": { request: request("x", { model: 0 }) },
  "a number that is too large": {
    request: request("x", { input: 2 ** 60 }),
  },
  "a time that is too old": { request: request("x"), at: Date.UTC(2019, 1) },
  "a time in the future": {
    request: request("x"),
    at: start + 26 * 60 * minute,
  },
  "an answer without its numbers": {},
};

for (const [name, step] of Object.entries(wrongSteps))
  test(`${name}: nothing of it counts, and what was read stays`, async () => {
    const r = reading();
    r.f.log("old.log", "1.0.0", 1000);
    r.f.log("new.log", "9.8.7", 2000);
    r.f.write("private-id", (c) => c.ask(0, request("a")));
    await r.read("private-id");
    const { failed, ...before } = r.states.get("private-id")!;
    // The other copy of the numbers is the same, so only the step is wrong.
    r.f.write("private-id", (c) => {
      c.ask(1, request("b")).step(2, step);
      if (step!.request?.id) c.row(2, [step!.request]);
      // The newest one is right.
      c.ask(3, request("d"));
    });
    assert.deepEqual(await r.read("private-id"), []);
    assert.deepEqual(r.states.get("private-id"), { ...before, failed: true });
    await r.read("private-id");
    assert.deepEqual(r.notes, [line("9.8.7")]);
    // Antigravity, or an update of Ducky, can repair it.
    r.f.write("private-id", (c) => c.ask(2, request("c")));
    assert.deepEqual(ids(await r.read("private-id")), ["b", "c", "d"]);
    assert.equal(r.states.get("private-id")!.failed, undefined);
  });

test("a file with other tables is an unknown format, with or without a version", async () => {
  const r = reading();
  r.f.write("one", (c) => c.db.exec("ALTER TABLE steps RENAME TO other"));
  r.f.write("two", (c) => c.db.exec("DROP TABLE gen_metadata"));
  r.f.write("two", (c) => c.step(0, { request: request("a") }));
  r.f.write("two", (c) => c.db.exec("DROP TABLE gen_metadata"));
  assert.deepEqual(await r.read("one", "two"), []);
  assert.deepEqual(r.states.get("one"), { offset: 0, failed: true });
  assert.deepEqual(r.notes, [line("of an unknown version")]);
  // A new version gets its own line, and only one.
  r.f.log("a.log", "2.0", 1000);
  await r.read("one", "two");
  assert.deepEqual(r.notes.slice(1), [line("2.0")]);
});

test("a later request whose two copies do not agree counts nothing", async () => {
  const r = reading();
  r.f.write("one", (c) => c.ask(0, request("a")));
  await r.read("one");
  for (const change of [{ input: 101 }, { read: 41 }, { model: 8 }]) {
    r.f.write("one", (c) =>
      c
        .ask(1, request("b"))
        .step(2, { request: request("c") })
        .row(2, [request("c", change)])
        // The newest ones have no second copy yet.
        .step(3, { request: request("d") }),
    );
    assert.deepEqual(await r.read("one"), []);
    assert.deepEqual(r.states.get("one")!.last, { step: 0, id: idOf("a") });
  }
  assert.equal(r.notes.length, 1);
  // The row names the request in a field that nobody knows.
  r.f.write("one", (c) =>
    c.db
      .prepare("UPDATE gen_metadata SET data=? WHERE idx=2")
      .run(message([[1, [[30, idOf("c")]]]])),
  );
  assert.deepEqual(await r.read("one"), []);
  // The name of the model is a number now.
  r.f.write("one", (c) =>
    c.db.prepare("UPDATE gen_metadata SET data=? WHERE idx=2").run(
      message([
        [
          1,
          [
            [17, [[2, usage(request("c"))]]],
            [21, 5],
          ],
        ],
      ]),
    ),
  );
  assert.deepEqual(await r.read("one"), []);
  r.f.write("one", (c) => c.row(2, [request("c")]));
  assert.deepEqual(ids(await r.read("one")), ["b", "c", "d"]);
});

test("a file that is locked fails without a line in the log, and the next read works", async () => {
  const r = reading();
  r.f.write("one", (c) => c.ask(0, request("a")));
  r.f.write("one", (c) => c.db.exec("PRAGMA journal_mode=WAL"));
  const writer = new DatabaseSync(r.f.path("one"));
  writer.exec("PRAGMA locking_mode=EXCLUSIVE; CREATE TABLE x (y)");
  await assert.rejects(r.read("one"), { code: "EBUSY" });
  assert.equal(r.states.size, 0);
  writer.close();
  assert.deepEqual(ids(await r.read("one")), ["a"]);
  assert.deepEqual(r.notes, []);
});

test("a request whose model has no name is unknown, and does not wait", async () => {
  const r = reading();
  r.clock.now = start + minute;
  r.f.write("one", (c) =>
    c
      .step(0, { type: 23, request: request("a", { model: 9 }) })
      .step(1, { request: request("b") })
      .row(1, [request("b")], { internal: "", shown: "" }),
  );
  const messages = await r.read("one");
  assert.deepEqual(
    messages.map((m) => m.model),
    ["unknown", "unknown"],
  );
  assert.equal(r.states.get("one")!.models, undefined);
});

test("many small requests without a name do not each search the whole table", async () => {
  const r = reading();
  r.f.write("one", (c) => {
    for (let i = 0; i < 50; i++)
      c.step(i, { type: 23, request: request("s" + i, { model: 9 }) });
    c.ask(50, request("a"));
  });
  const messages = await r.read("one");
  assert.equal(messages.filter((m) => m.model === "unknown").length, 50);
  assert.equal(messages.at(-1)!.model, "gemini-4-neon");
  const searches = r.asked.filter((sql) => sql.includes("FROM gen_metadata"));
  assert.ok(searches.length < 5, `${searches.length} searches`);
});

test("a new request waits for its model, and for ten minutes at most", async () => {
  const r = reading();
  r.f.write("one", (c) =>
    c
      .ask(0, request("a"), { at: start - 60 * minute })
      .step(1, { request: request("b", { model: 8 }) })
      .ask(2, request("c")),
  );
  r.clock.now = start + 9 * minute;
  // What came before it counts, and the read says that it is not whole.
  await assert.rejects(r.read("one"), { code: "EBUSY" });
  assert.deepEqual(r.states.get("one")!.last, { step: 0, id: idOf("a") });
  assert.equal(r.states.get("one")!.offset, 1);
  await assert.rejects(r.read("one"), { code: "EBUSY" });
  // The file is the same.
  r.clock.now = start + 10 * minute;
  assert.deepEqual(
    (await r.read("one")).map((m) => [nameOf(m.id), m.model]),
    [
      ["b", "unknown"],
      ["c", "gemini-4-neon"],
    ],
  );
  assert.deepEqual(r.notes, []);
});

test("a file that did not change is not read again, once it was read whole and saved", async () => {
  const r = reading();
  r.f.write("one", (c) => c.ask(0, request("a")));
  await r.read("one");
  const older = r.states.get("one")!;
  assert.deepEqual([await r.read("one"), steps(r.asked)], [[], 0]);
  r.f.write("one", (c) => c.ask(1, request("b")));
  await r.read("one");
  // What was read was not saved.
  r.states.set("one", older);
  assert.deepEqual(ids(await r.read("one")), ["b"]);
  r.states.delete("one");
  assert.deepEqual(ids(await r.read("one")), ["a", "b"]);
  assert.deepEqual([await r.read("one"), steps(r.asked)], [[], 0]);
});

test("a file that did not change is read again after an unknown format", async () => {
  const r = reading();
  r.f.write("one", (c) => c.ask(0, request("a")).step(1));
  await r.read("one");
  await r.read("one");
  assert.ok(steps(r.asked) > 0);
});

test("a failure forgets that the file was read whole", async () => {
  const f = antigravityHome();
  f.write("one", (c) => c.ask(0, request("a")));
  let broken = false;
  const disk: Disk = {
    ...diskHere,
    rows: (...args) =>
      broken
        ? Promise.reject(Object.assign(Error(), { code: "EBUSY" }))
        : diskHere.rows(...args),
  };
  const reader = antigravity({ disk, note() {} }, () => start);
  const [file] = [...(await reader.find([f.folder], ["one"])).values()][0];
  let state: ReadState | undefined;
  let saves = 0;
  const read = () =>
    reader.read(file, state, (_, next) => (saves++, (state = next)));
  await read();
  const first = state;
  // Another state makes it look again, and that fails.
  broken = true;
  state = undefined;
  await assert.rejects(read(), { code: "EBUSY" });
  broken = false;
  state = first;
  let asked = 0;
  const rows = disk.rows;
  disk.rows = (...args) => (asked++, rows(...args));
  await read();
  assert.ok(asked > 0);
  assert.equal(saves, 1);
});

const located = async (
  home: string,
  record: Partial<AgentRecord>,
  notes: string[] = [],
) => {
  const agent = { agentId: "x", provider: "antigravity", sessions: ["one"] };
  const records = openRecords(diskHere, home, undefined, (t) => notes.push(t));
  const [found] = (await records.locate([{ ...agent, ...record }])).values();
  return found;
};

test("a list of conversations with another form is unknown, and a locked one is read later", async () => {
  for (const change of [
    "ALTER TABLE conversation_summaries DROP COLUMN battle_id",
    `DROP TABLE conversation_summaries; CREATE TABLE conversation_summaries (
      conversation_id INTEGER, parent_conversation_id TEXT,
      spawner_conversation_id TEXT, battle_id TEXT);
      INSERT INTO conversation_summaries VALUES (5, '', '', '')`,
  ]) {
    const f = antigravityHome();
    f.write("one", (c) => c.ask(0, request("a")));
    const db = f.summaries({ id: "one" });
    db.exec(change);
    db.close();
    const notes: string[] = [];
    const { files, unknown, unlisted } = await located(f.home, {}, notes);
    assert.deepEqual([files, unknown, unlisted], [[], true, undefined]);
    assert.deepEqual(notes, [line("of an unknown version")]);
  }
  const f = antigravityHome();
  f.write("one", (c) => c.ask(0, request("a")));
  f.summaries({ id: "one" }).close();
  const writer = new DatabaseSync(join(f.root, "conversation_summaries.db"));
  writer.exec(`PRAGMA journal_mode=WAL; PRAGMA user_version=1;
    PRAGMA locking_mode=EXCLUSIVE; PRAGMA user_version=2`);
  const notes: string[] = [];
  const { unknown, unlisted } = await located(f.home, {}, notes);
  assert.deepEqual([unknown, unlisted, notes], [undefined, true, []]);
  writer.close();
  const again = await located(f.home, {}, notes);
  assert.deepEqual([again.files.length, again.unlisted], [1, undefined]);
});

test("each model has the name that its price has", async () => {
  const names = [
    ["Gemini Carbon (Medium)", "gemini-4-carbon", "gemini-4-carbon"],
    ["Gemini 3.5 Flash (Medium)", "gemini-3-flash-a", "gemini-3.5-flash"],
    ["", "gemini-4-neon", "gemini-4-neon"],
    ["Gemini Helium", "", "gemini-helium"],
    ["Claude Opus 5.6 (Thinking)", "x", "claude-opus-5-6"],
    ["Claude Sonnet", "claude-sonnet-5.6", "claude-sonnet-5-6"],
    ["", "", "unknown"],
  ];
  const r = reading();
  r.f.write("one", (c) =>
    names.forEach(([shown, internal], i) => {
      const own = request("r" + i, { model: i + 1 });
      c.step(i, { request: own }).row(i, [own], { internal, shown });
    }),
  );
  assert.deepEqual(
    (await r.read("one")).map((m) => m.model),
    names.map(([, , name]) => name),
  );
});

test("a conversation in another folder is found, and the newest copy counts", async () => {
  const f = antigravityHome();
  const other = join(f.home, "orca/agy-sessions");
  const copy = join(other, "account/conversations/one.db");
  const more = { also: [join(f.home, "nowhere"), other] };
  conversation(copy).ask(0, request("a")).close();
  assert.deepEqual((await located(f.home, {})).missing, ["one"]);
  const [file] = (await located(f.home, more)).files;
  assert.equal(file.path, copy);
  mkdirSync(dirname(f.path("one")), { recursive: true });
  copyFileSync(copy, f.path("one"));
  for (const [older, newer] of [
    [copy, f.path("one")],
    [f.path("one"), copy],
  ]) {
    utimesSync(older, 1000, 1000);
    utimesSync(newer, 2000, 2000);
    const { files } = await located(f.home, more);
    assert.deepEqual(
      files.map((found) => found.path),
      [newer],
    );
  }
  rmSync(copy);
  // Two agents with other folders are not in the same search.
  const records = openRecords(diskHere, f.home);
  rmSync(f.path("one"));
  conversation(copy).close();
  const agent = { agentId: "x", provider: "antigravity", sessions: ["one"] };
  const both = await records.locate([agent, { ...agent, ...more }]);
  assert.deepEqual(
    [...both.values()].map((l) => l.files.length),
    [0, 1],
  );
});
