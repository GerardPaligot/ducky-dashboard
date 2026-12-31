import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { harnessOf } from "../../shared/harness.ts";
import { workbench } from "../../shared/harness.fixture.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { learn, learnEnd, receive, replaceSnapshot, withLatest } =
  await import("./replace.ts");
const { client } = await import("./client.ts");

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

test("The prompts have the harness of the snapshot on screen", () => {
  client.setQueryData(["snapshot"], answer("one", 1000, "Task"));
  assert.deepEqual(harnessOf("/demo"), { kind: "ducky" });
  // The owner saved it, and no read ended since.
  replaceSnapshot((old) => ({
    ...old,
    harnesses: [{ place: "/demo", harness: workbench }],
  }));
  assert.deepEqual(harnessOf("/demo"), workbench);
  client.clear();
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

test("A merged pull request does not return from an older list, or from an open task", () => {
  const url = "https://github.com/example/notes/pull/17";
  const pr = {
    ...{ number: 17, title: "Change", url, branch: "topic" },
    ...{ ci: "passed" as const, review: "approved" as const },
    updatedAt: new Date(1000).toISOString(),
  };
  const list = (startedAt: number): Snapshot => ({
    ...answer("merge", startedAt, "Task"),
    prs: [{ ...pr, readAt: startedAt }],
  });
  learn(list(2000));
  assert.equal(withLatest(list(2000)).prs.length, 1);
  learnEnd(url.replace("notes", "Notes"), 3000);
  assert.equal(withLatest(list(2500)).prs.length, 0);
  // The answer of an open task says nothing about when it was read.
  assert.equal(withLatest({ ...list(2000), prs: [pr] }).prs.length, 0);
});
