import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type FolderCheck } from "../../../shared/schema/folders.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { hasAgents } from "../../../shared/services.ts";
import { hasCode, hasList, withoutList } from "../../../shared/tasks.ts";
import { work } from "../data/folders.ts";
import { answer } from "../server.ts";

const post = async (path: string, value: unknown) => {
  const response = await answer(path, {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};
const find = async (id: string) => {
  const { projects }: Snapshot = await (
    await answer("/api/page/overview")
  ).json();
  return projects!.find((p) => p.id === id)!;
};
const check = async (id: string): Promise<FolderCheck> =>
  (await answer("/api/page/folder?path=" + encodeURIComponent(id))).json();

test("the demo adds a folder without an origin, an agent tool or a list", async () => {
  const sourceId = work + "/scratch";
  assert.equal((await check(sourceId)).repository, undefined);
  const request = {
    ...{ sourceId, workspaceId: sourceId, tasks: withoutList(sourceId) },
    ...{ orchestrators: [], agents: "none" },
  };
  const refused = await post("/api/page/add-project", request);
  assert.match(refused.body.error, /no GitHub origin.*choose None for Code/);
  const saved = await post("/api/page/add-project", {
    ...request,
    code: "none",
  });
  assert.equal(saved.status, 200);
  const project = await find(saved.body.project.id);
  assert.equal(project.name, "scratch");
  assert.deepEqual(
    [hasAgents(project), hasCode(project), hasList(project)],
    [false, false, false],
  );
  const { added, links, tools } = await check(sourceId);
  assert.ok(added);
  assert.ok(tools.every((t) => !t.known));
  assert.deepEqual([links[0].code, links[0].agents], ["none", "none"]);
  // Its code cannot come from a service, and its main checkout is taken.
  const services = { projectId: project.id, tools: [], tasks: project.tasks };
  assert.equal((await post("/api/page/change-services", services)).status, 409);
  const second = await post("/api/page/add-project", {
    ...{ ...request, code: "none" },
    tasks: { tracker: "asana", kind: "project", id: "203" },
  });
  assert.equal(second.status, 409);
});

test("the demo changes the code of every project of a folder at once", async () => {
  const sourceId = work + "/garden";
  const add = async (more: object) =>
    (
      await post("/api/page/add-project", {
        ...{ sourceId, orchestrators: ["paseo"], workspaceId: sourceId },
        ...more,
      })
    ).body.project?.id;
  const asana = { tracker: "asana", kind: "project", id: "202" };
  const place = { workspaceId: undefined, workspaceName: "Second" };
  const first = await add({ tasks: { tracker: "github" } });
  const second = await add({
    ...{ ...place, tasks: asana, orchestrator: "paseo" },
  });
  const other = { tasks: withoutList(sourceId), orchestrator: "paseo" };
  assert.equal(
    await add({ ...place, ...other, workspaceName: "Third", code: "none" }),
    undefined,
  );
  const change = (projectId: string, tasks: object, code?: "none") =>
    post("/api/page/change-services", {
      ...{ projectId, tools: ["paseo"], tasks, code },
    });
  // The issues of the first one need the code of both.
  const refused = await change(second, asana, "none");
  assert.match(refused.body.error, /^The tasks in GitHub Issues need the code/);
  assert.equal(
    (await change(first, withoutList(sourceId), "none")).status,
    200,
  );
  assert.equal(hasCode(await find(second)), false);
  assert.equal((await change(second, asana)).status, 200);
  assert.equal((await find(first)).repository, "example/garden");
});

test("the demo keeps the code of a folder while a task needs it", async () => {
  const { sourceId } = await find("recipes");
  const { body, status } = await post("/api/page/change-services", {
    ...{ projectId: "recipes", tools: ["paseo"], code: "none" },
    tasks: withoutList(sourceId),
  });
  assert.equal(status, 409);
  assert.match(body.error, /cannot change while Ducky works on it/);
});
