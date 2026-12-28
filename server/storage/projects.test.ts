import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { openProjects } from "./projects.ts";
import { withServices } from "../../shared/services.ts";

const file = () => join(folder("storage"), "projects.sqlite");

const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";

const launchTables = `
  CREATE TABLE selection (id TEXT PRIMARY KEY) STRICT;
  INSERT INTO selection VALUES ('/work/app');
  CREATE TABLE assignments (
    requestId TEXT PRIMARY KEY,
    projectId TEXT NOT NULL REFERENCES projects(id),
    digest TEXT NOT NULL,
    record TEXT NOT NULL
  ) STRICT;
  INSERT INTO assignments VALUES ('${requestId}', '${id}', 'digest', '${JSON.stringify(
    {
      requestId,
      projectId: id,
      taskId: "42",
      profile: "auto",
      provider: "codex",
      createdAt: "",
      status: "started",
      agentId: "agent",
      workspaceId: "/work/app",
    },
  )}');`;

const oldest = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, paseoProjectId TEXT NOT NULL, asanaProjectId TEXT NOT NULL,
    workspaceId TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    workspaceName TEXT NOT NULL, repository TEXT NOT NULL,
    UNIQUE (paseoProjectId, asanaProjectId)
  ) STRICT;
  INSERT INTO projects VALUES
    ('${id}','/work/app','7','/work/app','Backlog','Base','example/app');`;

const previous = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, sourceId TEXT NOT NULL, asanaProjectId TEXT NOT NULL,
    workspaceId TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    workspaceName TEXT NOT NULL, repository TEXT NOT NULL,
    UNIQUE (sourceId, asanaProjectId)
  ) STRICT;
  ALTER TABLE projects ADD COLUMN asanaKind TEXT NOT NULL DEFAULT 'project'
    CHECK (asanaKind IN ('project', 'task'));
  INSERT INTO projects VALUES
    ('${id}','/work/app','7','/work/app','Backlog','Base','example/app','project'),
    ('${other}','/work/app','8','/work/other','Parent','Other','example/app','task');`;

const backlog: DuckyProject = withServices({
  id,
  sourceId: "/work/app",
  tasks: { tracker: "asana", kind: "project", id: "7" },
  workspaceId: "/work/app",
  name: "Backlog",
  workspaceName: "Base",
  repository: "example/app",
});
const parent: DuckyProject = withServices({
  ...backlog,
  id: other,
  tasks: { tracker: "asana", kind: "task", id: "8" },
  workspaceId: "/work/other",
  name: "Parent",
  workspaceName: "Other",
});
const issues: DuckyProject = withServices({
  ...backlog,
  id: "44444444-4444-4444-8444-444444444444",
  tasks: { tracker: "github" },
  workspaceId: "/work/issues",
  name: "app",
});

for (const [name, schema, expected] of [
  ["previous", previous, [backlog, parent]],
  ["oldest", oldest, [backlog]],
] as const)
  test(`The ${name} database keeps its projects and launches, and then accepts GitHub Issues`, () => {
    const path = file();
    const db = new DatabaseSync(path);
    db.exec(schema + launchTables);
    db.close();

    const first = openProjects(path);
    assert.deepEqual([...first.enabled()], ["/work/app"]);
    assert.deepEqual(first.list(), expected);
    const [launch] = first.assignments(id);
    assert.deepEqual([launch.agentId, launch.taskId], ["agent", "42"]);
    first.save(issues);
    // A launch still needs a project that exists.
    assert.throws(() =>
      first.reserve(
        { ...launch, requestId: crypto.randomUUID(), projectId: "missing" },
        "digest",
      ),
    );
    first.close();

    const copy = new DatabaseSync(path + ".before-github", { readOnly: true });
    assert.equal(
      copy.prepare("SELECT count(*) AS n FROM projects").get()?.n,
      expected.length,
    );
    assert.ok(copy.prepare("SELECT asanaProjectId FROM projects").get());
    copy.close();

    const before = readFileSync(path);
    const again = openProjects(path);
    assert.deepEqual(again.list(), [...expected, issues]);
    assert.equal(again.assignments(id)[0].requestId, requestId);
    again.close();
    assert.deepEqual(readFileSync(path), before);
  });

test("A new database stores each task source and makes no copy", () => {
  const path = file();
  const projects = openProjects(path);
  projects.enable("/work/app");
  for (const project of [backlog, parent, issues]) projects.save(project);
  // A checkout has one project for its issues.
  assert.throws(() =>
    projects.save({ ...issues, id: "again", workspaceId: "/work/again" }),
  );
  projects.rebind({ ...issues, workspaceId: "/work/moved" });
  projects.close();
  const again = openProjects(path);
  assert.deepEqual(again.list(), [
    backlog,
    parent,
    { ...issues, workspaceId: "/work/moved" },
  ]);
  again.close();
  assert.ok(!existsSync(path + ".before-github"));
});

test("The app of today goes once to the project of the followed checkout, and no other project gets one", () => {
  const path = file();
  const db = new DatabaseSync(path);
  db.exec(previous + launchTables);
  db.close();
  const first = openProjects(path);
  first.enable("/work/tools");
  first.save({ ...issues, sourceId: "/work/tools" });
  const apps = (store = first) =>
    store.all().map((p) => p.services.crashes?.app);
  assert.deepEqual(apps(), [undefined, undefined, undefined]);
  first.adoptServices("/work/app", "com.example.app");
  assert.deepEqual(apps(), ["com.example.app", undefined, undefined]);
  // Everything else works as before, with every tool that has the folder.
  assert.ok(first.all().every((p) => !p.services.agents.tools));
  // The owner takes it away, and it does not come back.
  const [owner] = first.all();
  const { crashes: _, ...without } = owner.services;
  first.rebind({ ...owner, services: without });
  first.adoptServices("/work/app", "com.example.app");
  first.close();
  const again = openProjects(path);
  assert.deepEqual(apps(again), [undefined, undefined, undefined]);
  again.close();
});

test("Nobody gets the app of today when the followed checkout is not in Ducky", () => {
  const path = file();
  const db = new DatabaseSync(path);
  db.exec(previous + launchTables);
  db.close();
  const projects = openProjects(path);
  projects.adoptServices("/work/elsewhere", "com.example.app");
  assert.ok(projects.all().every((p) => !p.services.crashes));
  projects.close();
});

test("What a project uses and pauses is there after a restart", () => {
  const path = file();
  const projects = openProjects(path);
  projects.enable("/work/app");
  const pausedAt = "2026-01-01T10:00:00.000Z";
  const chosen: DuckyProject = {
    ...issues,
    services: {
      agents: { tools: ["orca"] },
      tasks: { source: { tracker: "github" }, pausedAt },
      code: { repository: "example/app", resumedAt: pausedAt },
      crashes: { app: "com.example.app", pausedAt },
    },
  };
  projects.save(chosen);
  projects.close();
  const again = openProjects(path);
  assert.deepEqual(again.list(), [chosen]);
  again.close();
});
