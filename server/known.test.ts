import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { withServices } from "../shared/services.ts";
import { known as schema } from "../shared/schema/known.ts";
import { createKnown } from "./known.ts";
import { saveList } from "./lists.ts";
import { openStores } from "./storage/index.ts";

test("What Ducky knows of a project is said with its age, without a read", (t) => {
  const now = Date.parse("2026-03-01T10:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const stores = openStores(join(folder("known"), "ducky.sqlite"));
  t.after(() => stores.close?.());
  stores.projects.save(
    withServices({
      ...{ id: "app", name: "App", repository: "Example/App", sourceId: "app" },
      ...{ workspaceId: "app", workspaceName: "app" },
      tasks: { tracker: "github" },
    }),
  );
  stores.projects.enable("app");
  // Nothing but what was already read is here to be asked.
  const known = createKnown(
    {
      pullsReadAt: () => now,
      lastListed: () => ({ tasks: [], unread: false, prs: [] }),
    },
    stores,
    () => undefined,
  );
  const project = stores.projects.list()[0];
  known.remember({
    projects: [project] as never,
    sources: [],
    unavailable: [],
  });
  const task = { id: "Example/App#1", title: "Rename the tabs", url: "" };
  // Neither a completed task nor another person's issue is work of the owner.
  saveList(stores, "app", [
    task,
    { ...task, id: "2", completed: true },
    { ...task, id: "3", author: "sample-reader" },
  ]);
  const first = known.answer();
  assert.deepEqual(
    first.lists.map((l) => [l.readAt, l.tasks.map((x) => x.id)]),
    [["2026-03-01T10:00:00.000Z", ["Example/App#1"]]],
  );
  assert.equal(first.counts[0].pulls?.count, 0);
  schema.shape.lists.parse(first.lists);
  // Read again a minute later, without news.
  t.mock.timers.tick(60_000);
  saveList(stores, "app", [task]);
  assert.equal(known.answer().version, first.version);
  saveList(stores, "app", []);
  assert.notEqual(known.answer().version, first.version);
});
