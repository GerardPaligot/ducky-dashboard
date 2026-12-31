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
import { type World } from "./workflows.fixture.ts";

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
  store.rebind({ ...near[0], name: "Renamed" });
  assert.deepEqual(store.all()[0], { ...project, name: "Renamed" });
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
