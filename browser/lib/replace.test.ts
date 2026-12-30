import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { learn, receive, withLatest } = await import("./replace.ts");

const task = { id: "42", title: "Task", url: "" };
const answer = (run: string, startedAt: number, title: string): Snapshot => ({
  ...{ agents: [], prs: [], errors: {} },
  tasks: [{ ...task, title, readAt: startedAt }],
  refresh: { age: 0, running: false, run, startedAt },
});

test("An answer that was built earlier changes nothing", () => {
  const shown = answer("one", 2000, "New");
  assert.equal(receive(shown, answer("one", 1000, "Old")), shown);
  const next = answer("one", 2000, "Same time");
  assert.equal(receive(shown, next), next);
});

test("Another run of the server is taken, also with an earlier time", () => {
  const next = answer("two", 1000, "Restarted");
  assert.equal(receive(answer("one", 2000, "Before"), next), next);
});

test("Every list shows the newest state, and a new run forgets it", () => {
  learn(answer("one", 2000, "Renamed"));
  const list = answer("one", 3000, "Task");
  list.tasks = [task];
  assert.equal(withLatest(list).tasks[0].title, "Renamed");
  learn(answer("two", 1000, "Task"));
  assert.equal(withLatest(list).tasks[0].title, "Task");
});
