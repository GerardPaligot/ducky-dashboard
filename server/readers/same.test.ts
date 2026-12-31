import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { diskHere } from "../computers/disk.ts";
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
} from "../records.fixture.ts";
import { type Found, openRecords, type ReadState } from "../records.ts";

// What Claude Code and Codex gave before each tool had a reader of its own. A change of the
// code never changes these numbers.

const thread = (n: number) =>
  `01a2430c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const time = (minute: number) => `2026-12-20T10:0${minute}:00.000Z`;

async function readAll(home: string, provider: string, sessions: string[]) {
  const records = openRecords(diskHere, home);
  const agent = { agentId: "a", provider, sessions };
  const { files, ...rest } = (await records.locate([agent])).get(agent)!;
  const found: Record<string, Found> = {};
  const states: Record<string, ReadState> = {};
  for (const file of files) {
    found[file.key] = { messages: [], compactions: [] };
    await records.read(file, undefined, ({ messages, compactions }, state) => {
      found[file.key].messages.push(...messages);
      found[file.key].compactions.push(...compactions);
      states[file.key] = state;
    });
  }
  return { ...rest, found, states };
}

const whole = { unknown: undefined, unlisted: undefined };
const none = {
  ...{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 },
  ...{ fast: undefined, inside: undefined },
};

test("Claude Code gives the same numbers as before", async () => {
  const f = recordHome();
  const lines = [
    userLine(),
    claudeLine({
      ...{ id: "m1", at: time(1), input: 1, output: 2, read: 3 },
      ...{ written: 4, long: 5, fast: true },
    }),
    claudeCompaction({ id: "c1", at: time(2) }),
    claudeLine({ id: "bad", at: time(3) }).replace("input_tokens", "tokens"),
    claudeLine({ id: "m2", at: time(4), model: "sample-1", output: 7 }),
  ];
  f.add(f.claude("one"), ...lines, claudeLine({ id: "cut" }).slice(0, 90));
  const inside = [
    claudeLine({ id: "h1", at: time(5), input: 10 }),
    claudeCompaction({ id: "c2", at: time(6) }),
  ];
  f.add(f.claude("one", "agent-x"), ...inside);
  const model = "claude-haiku-4-5";
  assert.deepEqual(await readAll(f.home, "claude", ["one", "gone"]), {
    ...whole,
    missing: ["gone"],
    found: {
      one: {
        messages: [
          {
            ...{ ...none, id: "m1", model, at: time(1), input: 1, output: 2 },
            ...{ cacheRead: 3, cacheWrite: 4, cacheWriteLong: 5, fast: true },
          },
          { ...none, id: "m2", model: "sample-1", at: time(4), output: 7 },
        ],
        compactions: [{ id: "c1", at: time(2) }],
      },
      "one/agent-x": {
        messages: [
          {
            ...{ ...none, id: "h1", inside: "agent-x", model, at: time(5) },
            input: 10,
          },
        ],
        compactions: [],
      },
    },
    states: {
      one: {
        offset: Buffer.byteLength(lines.join("")),
        ...{ compactions: true, failed: true },
      },
      "one/agent-x": { offset: Buffer.byteLength(inside.join("")) },
    },
  });
});

test("Codex gives the same numbers as before", async () => {
  const f = recordHome();
  const [root, child] = [thread(1), thread(2)];
  const lines = [
    codexHead(root),
    codexModel("sample-1"),
    codexUsage(110, { input: 100, read: 40, output: 10 }, { at: time(1) }),
    codexCompaction({ at: time(2) }),
    codexSettings("priority"),
    codexUsage(150, { input: 30, output: 5 }, { at: time(3) }),
    codexUsage(150, {}).replace("cached_input_tokens", "hits"),
  ];
  f.add(f.codex(root), ...lines, codexUsage(900, { input: 1 }).slice(0, 80));
  const inside = [
    codexHead(child, {
      ...{ parent_thread_id: root, subagent_history_start_ordinal: 5 },
    }),
    codexUsage(1, { input: 9 }, { ordinal: 4 }),
    codexUsage(3, { input: 2 }, { ordinal: 6, at: time(4) }),
  ];
  f.add(f.codex(child), ...inside);
  const model = "sample-1";
  assert.deepEqual(await readAll(f.home, "codex", [root, thread(3)]), {
    ...whole,
    missing: [thread(3)],
    found: {
      [root]: {
        messages: [
          {
            ...{ ...none, id: root + ":110", model, at: time(1) },
            ...{ input: 60, output: 10, cacheRead: 40 },
          },
          {
            ...{ ...none, id: root + ":150", model, at: time(3) },
            ...{ input: 30, output: 5, fast: true },
          },
        ],
        compactions: [{ id: `${root}:${time(2)}`, at: time(2) }],
      },
      [child]: {
        messages: [
          {
            ...{ ...none, id: child + ":3", inside: child, model: "unknown" },
            ...{ at: time(4), input: 2 },
          },
        ],
        compactions: [],
      },
    },
    states: {
      [root]: {
        offset: Buffer.byteLength(lines.join("")),
        ...{ compactions: true, failed: true, fast: true, model },
      },
      [child]: { offset: Buffer.byteLength(inside.join("")) },
    },
  });
});
