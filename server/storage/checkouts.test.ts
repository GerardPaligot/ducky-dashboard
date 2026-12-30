import "../../testing/setup.ts";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { withServices } from "../../shared/services.ts";
import { folder } from "../../testing/folder.ts";
import { located } from "../located.ts";
import { computers, formatOf } from "./format.ts";
import { openStores } from "./index.ts";

const home = "/work/plants";
const [shed, attic] = ["computer-1a2b3c4d", "computer-5e6f7a8b"];

const project = withServices({
  ...{ id: crypto.randomUUID(), sourceId: home, name: "plants" },
  ...{ workspaceId: "main", workspaceName: "Main" },
  ...{ tasks: { tracker: "github" }, repository: "example/plants" },
});

const place = (computer: string) => ({
  ...{ home, computer, root: computer + ":/work/plants" },
  workspaceId: computer + ":/work/plants",
});

// A database of the release before, which has none of the new tables.
function before() {
  const path = join(folder("checkouts"), "ducky.sqlite");
  const stores = openStores(path);
  stores.projects.enable(home);
  stores.projects.save(project);
  stores.close();
  const db = new DatabaseSync(path);
  for (const table of ["checkouts", "computerStates", "computerLimits"])
    db.exec(`DROP TABLE ${table}`);
  db.exec("DROP TABLE computerTools; PRAGMA user_version = 35");
  db.close();
  return path;
}

function format(path: string) {
  const db = new DatabaseSync(path);
  try {
    return formatOf(db);
  } finally {
    db.close();
  }
}

test("A database of before opens unchanged, with every project on this Mac", () => {
  const path = before();
  const { close, limits, projects } = openStores(path);
  assert.deepEqual(projects.list(), [project]);
  assert.deepEqual(projects.checkouts(), []);
  assert.equal(limits.get().computers, undefined);
  const here = located(projects, project);
  assert(!("status" in here));
  assert.deepEqual([here.root, here.computer], [home, undefined]);
  close();
  assert.equal(format(path), 35);
});

test("The format rises when a project gets its first folder on another computer", () => {
  const path = before();
  const { close, projects } = openStores(path);
  projects.saveCheckout(place(shed));
  close();
  assert.equal(format(path), computers);
});

test("A project runs in one place, and a new clone does not move it", () => {
  const { close, projects } = openStores(before());
  const runs = () =>
    projects.checkoutsOf(home).flatMap((c) => (c.runs ? c.computer : []));
  projects.saveCheckout(place(shed));
  projects.saveCheckout(place(attic));
  assert.deepEqual(runs(), []);
  projects.runOn(home, shed);
  projects.runOn(home, attic);
  assert.deepEqual(runs(), [attic]);
  projects.saveCheckout({ ...place(attic), root: attic + ":/work/garden" });
  assert.deepEqual(runs(), [attic]);
  // A refusal changes nothing.
  assert.throws(() => projects.runOn(home, "computer-00000000"));
  assert.deepEqual(runs(), [attic]);
  projects.runOn(home);
  assert.deepEqual(runs(), []);
  close();
});
