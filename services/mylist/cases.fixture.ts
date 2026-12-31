import { type Commands, type Kept } from "../../shared/schema/task-commands.ts";
import { type Tools } from "../../server/sources/roles.ts";
import { type Cases } from "../cases.fixture.ts";

export const list = "6f1c2f5e-2f0b-4c53-9a53-0c8f3f3f5a10";

export const sampleCommands: Commands = {
  ...{ id: list, name: "Sample list", list: "sample-list", done: "done $1" },
  ...{ writers: "me", revision: 1, confirmedAt: "2026-01-01T00:00:00.000Z" },
};

// The store of the lists, in memory.
export function listsOf(commands: Commands): Tools["lists"] {
  const kept = new Map<string, Kept>();
  return {
    get: (id) => (id === commands.id ? commands : undefined),
    kept: (id) => kept.get(id),
    keep: (id, value) => void kept.set(id, value),
    closedSince: () => new Set(),
    whyRefused: async () => undefined,
  };
}

const line = { id: "1", title: "Task", text: "Text", blockedBy: [] };

export const cases: Cases = {
  tasks: {
    home: { repository: "example/app", tasks: { tracker: "mylist", id: list } },
    id: `mylist:${list}:1`,
    // No address leads to a task, so a text names it by its ID.
    url: `mylist:${list}:1`,
    page: "",
    missing: `mylist:${list}:99`,
    read: async () => ({ stdout: JSON.stringify(line) + "\n", stderr: "" }),
    tools: () => ({ lists: listsOf(sampleCommands) }),
  },
};
