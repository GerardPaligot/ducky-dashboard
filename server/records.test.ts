import "../testing/setup.ts";
import { test } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { type AgentRecord } from "./orchestrators/index.ts";
import {
  claudeCompaction,
  claudeLine,
  codexCompaction,
  codexHead,
  codexModel,
  codexSettings,
  codexUsage,
  recordHome,
  userLine,
} from "./records.fixture.ts";
import {
  openRecords,
  type ReadState,
  type RecordCompaction,
  type RecordMessage,
} from "./records.ts";

const thread = (n: number) =>
  `01a2430c-0000-7000-8000-${String(n).padStart(12, "0")}`;

// Reads like Ducky does, and keeps each message once.
function reader(home: string) {
  const records = openRecords(diskHere, home);
  const states = new Map<string, ReadState>();
  return {
    states,
    async read(...given: AgentRecord[]) {
      const messages: RecordMessage[] = [];
      const compactions: RecordCompaction[] = [];
      const missing: string[] = [];
      for (const located of (await records.locate(given)).values()) {
        missing.push(...located.missing);
        for (const file of located.files)
          await records.read(file, states.get(file.key), (found, state) => {
            messages.push(...found.messages);
            compactions.push(...found.compactions);
            states.set(file.key, state);
          });
      }
      return { compactions, messages, missing };
    },
  };
}

const claude = (...sessions: string[]): AgentRecord => ({
  ...{ agentId: "a", provider: "claude", sessions },
});
const codex = (...sessions: string[]): AgentRecord => ({
  ...{ agentId: "a", provider: "codex", sessions },
});

const outputs = (messages: RecordMessage[]) => messages.map((m) => m.output);

test("A message of Claude Code gives its numbers, and nothing of its text", async () => {
  const f = recordHome();
  const at = "2026-12-20T10:00:00.000Z";
  f.add(
    f.claude("one"),
    userLine(),
    claudeLine({
      ...{ id: "m1", at, input: 1, output: 2, read: 3, written: 4, long: 5 },
      fast: true,
    }),
    claudeLine({ model: "<synthetic>" }),
  );
  const { messages } = await reader(f.home).read(claude("one"));
  assert.deepEqual(messages, [
    {
      ...{ id: "m1", inside: undefined, model: "claude-haiku-4-5", at },
      ...{ input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
      ...{ cacheWriteLong: 5, fast: true },
    },
  ]);
});

test("Each read goes on where the last one ended, and only with whole lines", async () => {
  const f = recordHome();
  const r = reader(f.home);
  const next = claudeLine({ output: 2 });
  f.add(f.claude("one"), claudeLine({ output: 1 }), next.slice(0, 200));
  assert.deepEqual(outputs((await r.read(claude("one"))).messages), [1]);
  assert.deepEqual((await r.read(claude("one"))).messages, []);
  f.add(f.claude("one"), next.slice(200), claudeLine({ output: 3 }));
  assert.deepEqual(outputs((await r.read(claude("one"))).messages), [2, 3]);
  assert.equal(r.states.get("one")!.failed, undefined);
});

test("A line longer than what is read at once is read whole", async () => {
  const f = recordHome();
  f.add(
    f.claude("one"),
    claudeLine({ output: 1 }),
    userLine("é".repeat(1_500_000)),
    claudeLine({ output: 2 }),
  );
  const { messages } = await reader(f.home).read(claude("one"));
  assert.deepEqual(outputs(messages), [1, 2]);
});

test("A file that is cut is read again from its start", async () => {
  const f = recordHome();
  const r = reader(f.home);
  f.add(f.claude("one"), claudeLine({ output: 1 }), claudeLine({ output: 2 }));
  await r.read(claude("one"));
  f.replace(f.claude("one"), claudeLine({ output: 3 }));
  assert.deepEqual(outputs((await r.read(claude("one"))).messages), [3]);
});

test("The agents inside another one are found at any depth", async () => {
  const f = recordHome();
  f.add(f.claude("one"), claudeLine({ output: 1 }));
  f.add(f.claude("one", "agent-x"), claudeLine({ output: 2 }));
  f.add(f.claude("one", "workflows/wf_1/agent-y"), claudeLine({ output: 3 }));
  f.add(f.claude("one", "workflows/wf_1/journal"), claudeLine({ output: 9 }));
  f.add(f.claude("two", "agent-z"), claudeLine({ output: 9 }));
  const { messages } = await reader(f.home).read(claude("one"));
  assert.deepEqual(messages.map((m) => [m.inside, m.output]).sort(), [
    [undefined, 1],
    ["agent-x", 2],
    ["agent-y", 3],
  ]);
});

test("A conversation without a file is missing, and so is one in another folder", async () => {
  const f = recordHome();
  f.add(f.claude("one"), claudeLine());
  const { read } = reader(f.home);
  assert.deepEqual((await read(claude("one", "gone"))).missing, ["gone"]);
  const elsewhere = { ...claude("one"), home: join(f.home, "nowhere") };
  assert.deepEqual((await read(elsewhere)).missing, ["one"]);
  assert.deepEqual((await read(codex(thread(1)))).missing, [thread(1)]);
});

test("A line with another format is noted, and the others still count", async () => {
  const f = recordHome();
  f.add(
    f.claude("one"),
    claudeLine({ output: 1 }).replace("cache_read_input_tokens", "cache_hits"),
    claudeLine({ output: 2 }),
  );
  const r = reader(f.home);
  assert.deepEqual(outputs((await r.read(claude("one"))).messages), [2]);
  assert.equal(r.states.get("one")!.failed, true);
});

test("Codex counts each request once, with the model of its turn", async () => {
  const f = recordHome();
  const id = thread(1);
  const at = "2026-12-20T10:00:00.000Z";
  const repeated = codexUsage(400, {});
  f.add(
    f.codex(id),
    ...[codexHead(id), codexModel("sample-1")],
    codexUsage(110, { input: 100, read: 40, output: 10 }, { at }),
    codexUsage(400, { input: 280, read: 100, output: 10 }),
    ...[repeated, codexModel("sample-2")],
  );
  const r = reader(f.home);
  const { messages } = await r.read(codex(id));
  assert.deepEqual(messages[0], {
    ...{ id: id + ":110", inside: undefined, model: "sample-1", at },
    ...{ input: 60, output: 10, cacheRead: 40 },
    ...{ cacheWrite: 0, cacheWriteLong: 0, fast: undefined },
  });
  assert.deepEqual(
    messages.map((m) => m.input),
    [60, 180],
  );
  // The model stays known for the next read.
  f.add(f.codex(id), codexUsage(500, { input: 90, output: 10 }));
  const [next] = (await r.read(codex(id))).messages;
  assert.deepEqual([next.model, next.input], ["sample-2", 90]);
});

test("Codex notes a request at another speed than the standard one", async () => {
  const f = recordHome();
  const id = thread(1);
  const r = reader(f.home);
  let total = 0;
  const use = () => codexUsage(++total, { input: 1 });
  f.add(f.codex(id), codexHead(id), use());
  f.add(f.codex(id), codexSettings("default"), use());
  f.add(f.codex(id), codexSettings("priority"), use());
  const fast = async () =>
    (await r.read(codex(id))).messages.map((m) => !!m.fast);
  assert.deepEqual(await fast(), [false, false, true]);
  // It stays known for the next read, until another choice.
  f.add(f.codex(id), use(), codexSettings(null), use());
  assert.deepEqual(await fast(), [true, false]);
});

test("Codex counts the agents that a conversation started, without what they copied", async () => {
  const f = recordHome();
  const [root, child, grandchild, other] = [1, 2, 3, 4].map(thread);
  const start = (id: string, parent?: string, more: object = {}) =>
    codexHead(id, { parent_thread_id: parent, ...more });
  f.add(f.codex(root), start(root), codexUsage(1, { input: 1 }));
  f.add(
    f.codex(child),
    start(child, root, { subagent_history_start_ordinal: 5 }),
    start(root),
    codexUsage(1, { input: 1 }, { ordinal: 4 }),
    codexUsage(3, { input: 2 }, { ordinal: 6 }),
  );
  f.add(
    f.codex(grandchild, "2026/12/28"),
    ...[start(grandchild, child), codexUsage(3, { input: 3 })],
  );
  f.add(f.codex(other), start(other), codexUsage(9, { input: 9 }));
  const { messages } = await reader(f.home).read(codex(root));
  assert.deepEqual(messages.map((m) => [m.inside, m.input]).sort(), [
    [undefined, 1],
    [child, 2],
    [grandchild, 3],
  ]);
});

test("A conversation that Codex archived goes on where the last read ended", async () => {
  const f = recordHome();
  const id = thread(1);
  f.add(f.codex(id), codexHead(id), codexUsage(1, { input: 1 }));
  const r = reader(f.home);
  await r.read(codex(id));
  f.add(f.codex(id), codexUsage(3, { input: 2 }));
  const archive = join(f.home, ".codex/archived_sessions");
  mkdirSync(archive);
  renameSync(
    f.codex(id),
    join(archive, `rollout-2026-12-27T10-00-00-${id}.jsonl`),
  );
  const { messages } = await r.read(codex(id));
  assert.deepEqual(
    messages.map((m) => m.input),
    [2],
  );
});

test("The compactions of Claude Code and Codex are counted, without their text", async () => {
  const f = recordHome();
  const r = reader(f.home);
  const [first, second] = [
    "2026-12-20T10:00:00.000Z",
    "2026-12-20T11:00:00.000Z",
  ];
  f.add(f.claude("one"), claudeLine());
  assert.deepEqual((await r.read(claude("one"))).compactions, []);
  // A text that looks like one says nothing.
  f.add(f.claude("one"), userLine('"subtype":"compact_boundary"'));
  f.add(f.claude("one"), claudeCompaction({ id: "c1", at: first }));
  f.add(f.claude("one"), claudeCompaction({ id: "c2", at: second }));
  assert.deepEqual((await r.read(claude("one"))).compactions, [
    { id: "c1", at: first },
    { id: "c2", at: second },
  ]);
  const [id, other] = [thread(1), thread(2)];
  f.add(f.codex(id), codexHead(id), codexCompaction({ at: first }));
  f.add(f.codex(id), codexCompaction({ at: second }));
  f.add(f.codex(other), codexHead(other), codexModel("sample-1"));
  assert.deepEqual((await r.read(codex(id))).compactions, [
    { id: `${id}:${first}`, at: first },
    { id: `${id}:${second}`, at: second },
  ]);
  assert.deepEqual((await r.read(codex(other))).compactions, []);
});

test("A compaction of a helper agent is not one of the agent that started it", async () => {
  const f = recordHome();
  const r = reader(f.home);
  f.add(f.claude("one"), claudeLine());
  f.add(f.claude("one", "agent-x"), claudeLine(), claudeCompaction());
  assert.deepEqual((await r.read(claude("one"))).compactions, []);
  const [id, child] = [thread(1), thread(2)];
  f.add(f.codex(id), codexHead(id));
  f.add(f.codex(child), codexHead(child, { parent_thread_id: id }));
  f.add(f.codex(child), codexCompaction());
  assert.deepEqual((await r.read(codex(id))).compactions, []);
  // Its file does not say that they were counted.
  assert.deepEqual(
    [...r.states].filter(([, s]) => s.compactions).map(([key]) => key),
    ["one", id],
  );
});

test("A file that was read before the compactions counted is read once more", async () => {
  const f = recordHome();
  const r = reader(f.home);
  f.add(f.claude("one"), claudeLine({ output: 1 }), claudeCompaction());
  f.add(f.claude("one", "agent-x"), claudeLine({ output: 2 }));
  await r.read(claude("one"));
  for (const [key, { compactions, ...state }] of r.states)
    r.states.set(key, state);
  const again = await r.read(claude("one"));
  assert.deepEqual(outputs(again.messages), [1]);
  assert.equal(again.compactions.length, 1);
  const { compactions, messages } = await r.read(claude("one"));
  assert.deepEqual([compactions, messages], [[], []]);
});

test("the records of another computer are read there, and never here instead", async () => {
  const { home } = recordHome();
  const computer = "computer-1a2b3c4d";
  const there: string[] = [];
  const disk = {
    ...diskHere,
    async list(place: string) {
      there.push(place);
      return [];
    },
  };
  const agent = { ...claude("one"), agentId: computer + "_a" };
  const locate = async (homeOn?: () => string) => {
    const records = openRecords(disk, home, homeOn);
    return [...(await records.locate([agent])).values()][0];
  };
  // Before its first answer, nobody knows where they are, which is not that they are gone.
  assert.equal((await locate()).unlisted, true);
  assert.deepEqual(there, []);
  assert.equal((await locate(() => "/account")).unlisted, undefined);
  assert.deepEqual(there, [computer + ":/account/.claude/projects"]);
});
