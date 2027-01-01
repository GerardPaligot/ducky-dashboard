import "../testing/setup.ts";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { withServices } from "../shared/services.ts";
import { folder } from "../testing/folder.ts";
import { garden } from "./compass.fixture.ts";
import { start } from "./lessons.fixture.ts";
import { howToReview, uncheckedTitles } from "./reviews.ts";
import { openProjects } from "./storage/projects.ts";
import { titlesHere } from "./titles.ts";
import { mergeable } from "./final.fixture.ts";
import { automatic, byHand, world, type World } from "./workflows.fixture.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const list = uuid(1);
const names = /My own list/;

// Another project of the same repository and folder, with a list of the owner.
const beside = (project: DuckyProject): DuckyProject => ({
  ...withServices({
    ...{ name: "Mine", repository: project.repository },
    ...{ sourceId: project.sourceId, workspaceId: "/other" },
    ...{ workspaceName: "Other", tasks: { tracker: "mylist", id: list } },
  }),
  id: uuid(2),
});

function addList({ dbPath, project }: World) {
  const store = openProjects(dbPath);
  store.save(beside(project));
  store.close();
}

test("A project says if it is near a list of the owner, and no row keeps that", () => {
  const store = openProjects(join(folder("storage"), "projects.sqlite"));
  const project: DuckyProject = {
    ...withServices({
      ...{ name: "App", repository: "example/app", sourceId: "/app" },
      ...{ workspaceId: "/app", workspaceName: "Main" },
      tasks: { tracker: "github" } as const,
    }),
    id: uuid(3),
  };
  store.enable("/app");
  store.save(project);
  assert.deepEqual(store.list(), [project]);
  store.save(beside(project));
  const near = store.list();
  assert.deepEqual(
    near.map((p) => p.ownLists),
    [true, true],
  );
  // The page and the start of an agent read them here.
  assert.deepEqual(store.all(), near);
  store.rebind({ ...near[0], name: "Renamed" });
  assert.equal(store.all()[0].name, "Renamed");
  // A project that was removed counts for no other one.
  store.save({
    ...beside(project),
    ...{ id: uuid(4), sourceId: "/gone", workspaceId: "/gone" },
  });
  store.disable("/app");
  assert.equal(store.all()[0].ownLists, undefined);
  assert.equal(store.all()[2].ownLists, true);
});

for (const isBeside of [false, true])
  test(`A review started from the page names ${isBeside ? "the list of a project beside" : "no list that nobody uses"}`, async (t) => {
    const w = await world(t, automatic);
    await w.reviewing(mergeable);
    if (isBeside) addList(w);
    // As the page has it, which the server compares with its own prompt.
    const project = (await w.read()).projects!.find(
      (p) => p.id === w.project.id,
    )!;
    const { requestId } = await byHand({ ...w, project }, "reviewer", "paseo", {
      comments: { account: "sample-owner", audience: "public" },
    });
    const { prompt } = w.state.started.find((s) => s.requestId === requestId)!;
    assert.equal(/your own list/.test(prompt), isBeside);
  });

test("The job to learn names the list only where a project beside has one", async (t) => {
  const l = await start(t);
  const promptOf = async () => {
    assert.equal((await l.learn()).status, 200);
    const { status } = await l.ask({ rules: [] });
    assert.equal(status, 200);
    const { prompt, requestId } = l.learners().at(-1)!;
    l.w.end(l.w.agent(requestId));
    return prompt;
  };
  assert.doesNotMatch(await promptOf(), names);
  addList(l.w);
  l.merge(4);
  assert.match(await promptOf(), names);
});

for (const isBeside of [false, true])
  test(`The job of the compass ${isBeside ? "names the list of a project beside" : "names no list that nobody uses"}`, async (t) => {
    const g = await garden(t);
    if (isBeside) addList(g);
    g.decided([{ said: "Keep it on the phone" }]);
    const { status, body } = await g.propose();
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(names.test(g.compassAgents()[0].prompt), isBeside);
  });

test("What a reviewer reads names the list only for its project, and a hidden title says where it is from", () => {
  assert.doesNotMatch(JSON.stringify(howToReview()), names);
  assert.match(JSON.stringify(howToReview([], true)), names);
  const errorOf = (project?: DuckyProject) =>
    (uncheckedTitles(project).body as { error: string }).error;
  const project = { ownLists: true } as DuckyProject;
  assert.match(errorOf(), /the tasks in Asana\. Send/);
  assert.match(errorOf(project), /the tasks in Asana or My own list\. Send/);
  const run = (taskId: string, title: string) => ({ taskId, title });
  assert.deepEqual(
    titlesHere({
      splits: { list: () => [] },
      workflows: {
        runs: () => [
          run("42", "One of Asana"),
          run(`mylist:${list}:a`, "One of the owner"),
          run("example/app#1", "An issue"),
        ],
      },
    } as unknown as Parameters<typeof titlesHere>[0]),
    ["One of Asana", { ownList: "One of the owner" }],
  );
});
