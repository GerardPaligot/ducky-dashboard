import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { folderRepository, writtenIn } from "../services/none/index.ts";
import { type HereAnswer } from "../shared/schema/events.ts";
import { folder } from "../testing/folder.ts";
import { createContext } from "./context.ts";
import { link } from "./prepared.fixture.ts";
import { here } from "./routes/here.ts";
import { type Call } from "./route.ts";
import { fakeServices } from "./services.fixture.ts";

const issues = { tracker: "github" } as const;

function world(t: TestContext) {
  const dbPath = join(folder("here"), "db.sqlite");
  const at = (sourceId: string, name: string, repository: string) => ({
    ...{ sourceId, name, repository, workspaceId: name },
    ...{ workspaceName: "Main", tasks: issues },
  });
  link(dbPath, [
    at("/work/app", "App", "Example/App"),
    at("/work/app/docs", "Docs", "example/docs"),
    {
      ...at("/work/app/docs", "Design", "example/docs"),
      tasks: { tracker: "asana", kind: "project", id: "7" },
    },
    at("/work/other", "Other", "example/other"),
    at("computer-1a2b3c4d:/work/far", "Far", "example/far"),
    {
      ...at("/work/notes", "Notes", folderRepository("/work/notes")),
      tasks: writtenIn("/work/notes"),
    },
  ]);
  const ducky = createContext({ ...fakeServices, dbPath });
  t.after(() => ducky.close());
  const [route] = here(ducky);
  return async (query: string) => {
    const call = { query: new URLSearchParams(query) } as Call;
    const { body } = (await route.answer(call)) as { body: HereAnswer };
    return body.projects;
  };
}

const namesOf = (projects: HereAnswer["projects"]) =>
  projects
    .filter((p) => p.here)
    .map((p) => p.name)
    .sort();

test("The project of a folder is the one of the longest folder that holds it", async (t) => {
  const ask = world(t);
  const app = "App in Example/App";
  const both = ["Design in example/docs", "Docs in example/docs"];
  for (const [query, expected] of [
    ["folder=/work/app", [app]],
    ["folder=/work/app/src/ui", [app]],
    ["folder=/work/application", []],
    ["folder=/work/app/docs/a", both],
    ["folder=/work", []],
    ["folder=/work/far", []],
    ["folder=/work/notes/x", ["Notes"]],
    // The worktree of a task, with its main checkout.
    ["folder=/trees/one&folder=/work/app", [app]],
    ["", []],
  ] as const)
    assert.deepEqual(namesOf(await ask(query)), expected, query);
});

test("Without its folder, a project is known by its repository", async (t) => {
  const ask = world(t);
  const remote = (address: string, folder = "/trees/one") =>
    ask(new URLSearchParams({ folder, remote: address }).toString());
  for (const address of [
    "git@github.com:example/app.git",
    "https://github.com/EXAMPLE/app",
    "ssh://git@github.com/example/app.git",
  ])
    assert.deepEqual(namesOf(await remote(address)), ["App in Example/App"]);
  assert.deepEqual(namesOf(await remote("git@elsewhere.test:a/b.git")), []);
  // The folder says more than the repository.
  assert.deepEqual(
    namesOf(await remote("git@github.com:example/app.git", "/work/other")),
    ["Other in example/other"],
  );
  // Never the path of a folder.
  assert.ok(!JSON.stringify(await ask("")).includes("/work"));
  assert.equal((await ask("")).length, 6);
});
