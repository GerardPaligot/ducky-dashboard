import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type LinkedProject,
  type SourceProject,
} from "../../shared/schema/projects.ts";
import {
  type ProjectServices,
  type ServiceStatus,
} from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { withServices } from "../../shared/services.ts";
import { crashProject, noticesFor, usedServices } from "./services.ts";
import { removedTool, toolsOf } from "./work.ts";

const project = (
  id: string,
  uses: ServiceStatus[],
  services: Partial<ProjectServices> = {},
): LinkedProject =>
  withServices(
    {
      ...{ id, name: id, sourceId: "/work/app", repository: "example/app" },
      ...{ workspaceId: "w-" + id, workspaceName: "Main" },
      ...{ tasks: { tracker: "github" as const }, uses },
    },
    services,
  );

const folder: SourceProject = {
  ...{ id: "/work/app", name: "app", repository: "example/app" },
  ...{ orchestrators: ["paseo", "orca"], workspaceCount: 0, workspaces: [] },
  canStart: false,
};

const snapshot = (
  projects: LinkedProject[],
  more: Partial<Snapshot> = {},
): Snapshot => ({
  ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
  ...{ fetchedAt: "2026-01-01T00:00:00.000Z", sources: [folder] },
  ...{ projects, ...more },
});

const code: ServiceStatus = { id: "github", role: "code" };
const off = "2026-01-01T00:00:00.000Z";

test("a service is in the menu once a project uses it, with the projects that have its problem", () => {
  const broken = { ...code, problem: "No access." };
  const used = usedServices(
    snapshot([project("one", [code]), project("two", [broken])]),
  );
  assert.deepEqual(used, [
    {
      ...{ id: "github", name: "GitHub", paused: false },
      ...{ problem: "No access.", projects: ["two"] },
    },
  ]);
});

test("a service is paused once every project that uses it paused it", () => {
  const paused = { ...code, pausedAt: off };
  const both = (second: ServiceStatus) =>
    usedServices(
      snapshot([project("one", [paused]), project("two", [second])]),
    )[0].paused;
  assert.equal(both(code), false);
  assert.equal(both(paused), true);
});

test("a folder without tasks uses its agent tools, also while one is silent", () => {
  const names = (more: Partial<Snapshot>) =>
    usedServices(snapshot([], more)).map((s) => [s.id, s.problem]);
  assert.deepEqual(names({}), [
    ["paseo", undefined],
    ["orca", undefined],
  ]);
  assert.deepEqual(
    names({
      errors: { orca: "No answer." },
      sources: [{ ...folder, orchestrators: ["paseo"] }],
    }),
    [
      ["paseo", undefined],
      ["orca", "No answer."],
    ],
  );
  assert.deepEqual(names({ sources: [] }), []);
});

test("a notice names its projects, and the page of a project leaves it to the services", () => {
  const broken = project("two", [{ ...code, problem: "No access." }]);
  const data = snapshot([project("one", [code]), broken], {
    errors: { github: "No access.", backup: "No copy." },
  });
  assert.deepEqual(noticesFor(data), [
    ["github", "No access. In two."],
    ["backup", "No copy."],
  ]);
  assert.deepEqual(noticesFor(data, broken), [["backup", "No copy."]]);
});

test("a crash belongs to the project with its app, and the one on screen wins", () => {
  const crashes = { app: "com.example.App" };
  const data = snapshot([
    project("none", []),
    project("one", [], { crashes }),
    project("two", [], { crashes }),
  ]);
  const crash = { app: "com.example.app" };
  assert.equal(crashProject(crash, data)?.id, "one");
  assert.equal(crashProject(crash, data, "two")?.id, "two");
  assert.equal(crashProject(crash, data, "none")?.id, "one");
  assert.equal(crashProject({ app: "com.example.other" }, data), undefined);
});

test("an agent starts only in a tool of its project, and a removed one says so", () => {
  const paseo = project("one", [], { agents: { tools: ["paseo"] } });
  const every = project("two", []);
  const alone = snapshot([paseo]);
  assert.deepEqual(toolsOf(alone, folder.id), ["paseo"]);
  assert.match(removedTool("orca", alone, folder.id)!, /does not use Orca/);
  assert.equal(removedTool("paseo", alone, folder.id), undefined);
  // The folder keeps what another project of it uses.
  const both = snapshot([paseo, every]);
  assert.deepEqual(toolsOf(both, folder.id), ["paseo", "orca"]);
  assert.deepEqual(toolsOf(both, folder.id, paseo), ["paseo"]);
});
