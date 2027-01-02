import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addingFor,
  chosenTasks,
  firstTools,
  firstTracker,
  type Choices,
} from "./add-project.ts";
import { type FolderCheck } from "./schema/folders.ts";
import { type TaskSource } from "./schema/tasks.ts";
import { withoutList } from "./tasks.ts";

const root = "/work/app";
const github: TaskSource = { tracker: "github" };
const written = withoutList(root);

const folder = (more: Partial<FolderCheck> = {}): FolderCheck => ({
  ...{ id: root, name: "app", repository: "example/app", added: false },
  ...{ workspaces: [{ id: root, name: "main" }], links: [] },
  tools: [
    { id: "orca", known: false },
    { id: "paseo", known: true },
  ],
  ...more,
});

const link = (
  tasks: TaskSource,
  more: Partial<FolderCheck["links"][number]> = {},
) => ({
  ...{ name: "App", tasks, workspaceId: root, workspaceName: "Main" },
  ...{ gone: false, ...more },
});

const adding = (more: Partial<Choices> = {}) =>
  addingFor({
    ...{ folder: folder(), wanted: ["paseo"], tracker: "github" },
    ...{ tasks: github, code: true, placed: "main", name: "app" },
    toolFor: ([first]) => first ?? "orca",
    ...more,
  });

test("Only a list that the owner must find keeps the form waiting", () => {
  const list = { id: "7", kind: "project", name: "App" } as const;
  assert.deepEqual(chosenTasks(written.tracker, undefined, root), written);
  assert.deepEqual(chosenTasks("github", undefined, root), github);
  assert.equal(chosenTasks("asana", undefined, root), undefined);
  // Its own form says it.
  assert.equal(chosenTasks("mylist", undefined, root), undefined);
  assert.deepEqual(chosenTasks("asana", list, root), {
    ...{ tracker: "asana", kind: "project", id: "7" },
  });
});

test("The tools that have the folder come first, or else one that works", () => {
  const first = ([one]: string[]) => one as "orca";
  assert.deepEqual(firstTools(folder(), first), ["paseo"]);
  const problem = "Orca does not answer.";
  const none = (...problems: (string | undefined)[]) =>
    folder({
      tools: (["orca", "paseo"] as const).map((id, i) => ({
        ...{ id, known: false, problem: problems[i] },
      })),
    });
  assert.deepEqual(firstTools(none(), first), ["orca"]);
  assert.deepEqual(firstTools(none(problem), first), ["paseo"]);
  assert.deepEqual(firstTools(none(problem, problem), first), []);
});

test("The first tasks are those of the repository, or the links that come back", () => {
  assert.equal(firstTracker(folder(), true, []), "github");
  const alone = folder({ repository: undefined });
  assert.equal(firstTracker(alone, false, []), written.tracker);
  const removed = folder({ links: [link(github)] });
  assert.equal(firstTracker(removed, true, []), "none");
  const added = folder({ added: true, links: [link(github)] });
  assert.equal(firstTracker(added, true, []), "asana");
});

test("A new project takes the main checkout, or a worktree when other tasks have it", () => {
  const first = adding();
  assert.ok(first.isReady());
  assert.deepEqual(first.request, {
    ...{ sourceId: root, orchestrators: ["paseo"], tasks: github },
    ...{ code: undefined, agents: undefined, workspaceId: root },
  });
  const second = adding({
    folder: folder({ added: true, links: [link(written)] }),
  });
  assert.equal(second.place, "new");
  assert.ok(second.isReady());
  assert.deepEqual(second.request, {
    ...{ sourceId: root, orchestrators: ["paseo"], tasks: github },
    ...{ code: undefined, agents: undefined },
    ...{ workspaceName: "app", orchestrator: "paseo" },
  });
});

test("Choices that cannot work say why", () => {
  const taken = folder({ added: true, links: [link(github)] });
  assert.match(adding({ folder: taken }).conflict!, /already/);
  const other = folder({ added: true, links: [link(written)] });
  assert.match(
    adding({ folder: other, wanted: "none" }).conflict!,
    /Choose an agent tool\./,
  );
  assert.match(
    adding({ placed: "new", name: "main" }).conflict!,
    /existing workspace/,
  );
  assert.match(adding({ placed: "new", name: "-x" }).conflict!, /hyphen/);
  assert.ok(!adding({ wanted: [] }).isReady());
  // A folder that is there already, with nothing to add.
  const same = adding({ folder: taken, tracker: "none", tasks: undefined });
  assert.ok(!same.isReady());
  assert.ok(same.isReady(true));
});

test("A removed project without an agent tool comes back as it was", () => {
  const links = [link(written, { agents: "none" })];
  const { idle, request } = adding({
    ...{ folder: folder({ links }), tracker: "none", tasks: undefined },
  });
  assert.ok(idle);
  assert.deepEqual(request, {
    ...{ sourceId: root, orchestrators: [], tasks: written },
    ...{ code: undefined, agents: "none", workspaceId: root },
  });
});
