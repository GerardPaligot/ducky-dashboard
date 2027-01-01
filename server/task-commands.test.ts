import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { folder } from "../testing/folder.ts";
import { diskHere } from "./computers/disk.ts";
import { ownLists, phone } from "./own-lists.fixture.ts";
import { inProject, namesFileOf } from "./task-commands.ts";

const failed = (answer: { status: number; body: any }) => [
  answer.status,
  answer.body.error,
];

test("The commands need a confirmation, a complete form and `$1`", async (t) => {
  const w = await ownLists(t);
  const { list } = w.commands;
  const unconfirmed = [400, "Confirm that you read the commands first."];
  for (const confirmed of [undefined, false, "true"]) {
    const without = { ...w.commands, confirmed };
    assert.deepEqual(
      failed(await w.post("task-commands", without)),
      unconfirmed,
    );
    assert.deepEqual(
      failed(await w.post("task-commands/try", { list, confirmed })),
      unconfirmed,
    );
  }
  const post = async (change: object) =>
    (await w.post("task-commands", { ...w.commands, ...change })).status;
  for (const wrong of [
    { name: "" },
    { name: "Two\nlines" },
    { list: " " },
    { list: "x".repeat(4001) },
    { writers: "all" },
    { more: true },
    { done: "touch x" },
    { done: "touch $10" },
  ])
    assert.equal(await post(wrong), 400, JSON.stringify(wrong).slice(0, 60));
  assert.equal(await post({ done: undefined }), 200);
  assert.equal((await w.request("GET", "task-commands")).status, 404);
});

test("A change needs the revision that the form showed", async (t) => {
  const w = await ownLists(t);
  const { id } = await w.save();
  const show = async () =>
    (await w.request("GET", "task-commands?id=" + id)).body;
  assert.equal((await show()).revision, 1);
  const change = (revision: number | undefined, name: string) =>
    w.post("task-commands", { ...w.commands, id, revision, name });
  assert.deepEqual((await change(1, "New name")).body, { id, revision: 2 });
  for (const old of [1, undefined])
    assert.deepEqual(failed(await change(old, "Late")), [
      409,
      "These commands changed. Open the form again.",
    ]);
  // Nothing differs.
  assert.deepEqual((await change(2, "New name")).body, { id, revision: 2 });
  assert.equal((await show()).name, "New name");
  const gone = { ...w.commands, id: crypto.randomUUID(), revision: 1 };
  assert.equal((await w.post("task-commands", gone)).status, 409);
});

test("Try it says what the command gives, and keeps nothing", async (t) => {
  const w = await ownLists(t);
  const rows = "abcdefg".split("").map((id) => ({ id, title: "Task " + id }));
  w.write(...rows, { id: "-rf", title: "Wrong" });
  const tryIt = (list = w.commands.list) =>
    w.post("task-commands/try", { list, confirmed: true });
  const { body } = await tryIt();
  assert.deepEqual([body.tasks, body.count], [rows.slice(0, 5), 7]);
  assert.match(body.skipped.reasons[0], /^Line 8: /);
  assert.deepEqual(failed(await tryIt("echo Broken >&2; exit 3")), [
    409,
    "Broken",
  ]);
  const both = await Promise.all([tryIt("sleep 0.2"), tryIt()]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await tryIt()).status, 200);
  assert.deepEqual(w.did(), []);
});

test("A command never names a file of a project", async (t) => {
  const w = await ownLists(t);
  await w.project();
  const file = join(w.root, "list.sh");
  writeFileSync(file, "");
  // Git keeps a worktree in the main checkout, and writes there where it is.
  const tree = folder("tree");
  mkdirSync(join(w.root, ".git/worktrees/tree"), { recursive: true });
  writeFileSync(
    join(tree, ".git"),
    `gitdir: ${join(w.root, ".git/worktrees/tree")}\n`,
  );
  const link = join(w.files, "link");
  symlinkSync(w.root, link);
  for (const path of [
    file,
    join(w.root, "not-there-yet"),
    join(tree, "deep/list.sh"),
    join(link, "list.sh"),
    relative(homedir(), file),
    "~/" + relative(homedir(), file),
    "$HOME/" + relative(homedir(), file),
    '"${HOME}/' + relative(homedir(), file) + '"',
  ])
    for (const request of [
      { list: `cat < ${path}|sort` },
      { done: `FILE=${path} run "$1"` },
    ]) {
      const answer = await w.post("task-commands", {
        ...w.commands,
        ...request,
      });
      assert.deepEqual(failed(answer), [400, inProject], path);
      if (request.list) {
        const tried = { list: request.list, confirmed: true };
        assert.deepEqual(failed(await w.post("task-commands/try", tried)), [
          400,
          inProject,
        ]);
      }
    }
});

test("A folder with a space, and one that only begins with the same name", async () => {
  const home = folder("home");
  const root = join(home, "my app");
  mkdirSync(root);
  const isIn = (command: string) =>
    namesFileOf(diskHere, [root], command, home);
  assert.ok(await isIn(`'${root}/list.sh'`));
  assert.ok(await isIn("~/my\\ app/list.sh"));
  assert.ok(await isIn(`"$HOME/my app/list.sh"`));
  assert.equal(await isIn(`'${root}-list/list.sh'`), false);
  assert.equal(await isIn("~/tools/list.sh --all"), false);
  assert.equal(await isIn("gh issue list --jq '.[] | tojson'"), false);
});

test("A folder of a project counts without a slash, and from another folder", async () => {
  const home = folder("home");
  const root = join(home, "proj");
  const deep = join(home, "work/my app");
  for (const at of [root, deep, join(home, "tools")])
    mkdirSync(at, { recursive: true });
  const isIn = (command: string) =>
    namesFileOf(diskHere, [root, deep], command, home);
  for (const command of [
    "cd proj && sh list.sh",
    "npm --prefix proj run list",
    "npm --prefix=proj run list",
    "make -C proj list",
    "make -Cproj list",
    "sh -c 'cd proj; sh list.sh'",
    'cd "work/my app" && sh list.sh',
    'cd "$HOME/work/my app" && sh list.sh',
    "cd ~/work/my\\ app && sh list.sh",
    "cd work && sh 'my app/list.sh'",
    "cd work && cd 'my app' && sh list.sh",
  ])
    assert.ok(await isIn(command), command);
  for (const command of [
    "cd tools && sh list.sh",
    "sh tools/list.sh project",
    "cd work && sh list.sh 'my apps'",
    "gh issue list --label 'my app'",
  ])
    assert.equal(await isIn(command), false, command);
});

test("A link that comes after the save stops the next run", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = await ownLists(t);
  const place = join(w.files, "later");
  mkdirSync(place);
  writeFileSync(join(place, "list"), '{"id":"a","title":"First"}\n');
  const { id, repository, tasks } = await w.project({
    ...{ list: `cat ${place}/list`, done: `echo "$1" >> ${place}/done` },
  });
  const read = async () => {
    const { errors } = await w
      .ducky()
      .services.readProjectSources(tasks, repository);
    return Object.values(errors).join();
  };
  assert.equal(await read(), "");
  const { renameSync } = await import("node:fs");
  renameSync(place, join(w.root, "later"));
  symlinkSync(join(w.root, "later"), place);
  t.mock.timers.tick(301_000);
  await read();
  await w.ducky().services.arrived();
  for (let i = 0; i < 50 && !(await read()); i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(await read(), /names a file of a project/);
  await assert.rejects(
    w.ducky().services.markTask(`mylist:${tasks.id}:a`),
    /A command of the owner failed/,
  );
  assert.ok(id);
});

test("Nothing that a page or the log gets has a command", async (t) => {
  const w = await ownLists(t);
  const mark = "invented-word";
  const { id } = await w.project({
    ...{ list: `${w.commands.list} # ${mark}`, done: `false "$1" ${mark}` },
  });
  const pages = async () =>
    JSON.stringify([
      await w.ducky().overview.recent(),
      (await w.ducky().projectView(id).show(true)).value,
    ]);
  assert.match(await pages(), /First/);
  assert.ok(!(await pages()).includes(mark));
  const { tasks } = w.ducky().projects.list()[0];
  await assert.rejects(w.ducky().services.markTask(`mylist:${tasks.id}:a`));
  assert.ok(!w.logged.join("").includes(mark));
  assert.ok(!(await pages()).includes(mark));
});

test("A phone cannot choose such a list, and keeps the one that is there", async (t) => {
  const w = await ownLists(t);
  const tasks = await w.save();
  const refused = [
    403,
    "Only the page on the computer of Ducky can choose this list. Nothing was changed.",
  ];
  assert.deepEqual(failed(await w.bind(tasks, phone)), refused);
  const { body } = await w.bind(tasks);
  const projectId = body.project.id;
  const change = (list: object) =>
    w.post(
      "projects/services",
      { projectId, tools: [], tasks: list, code: "none" },
      phone,
    );
  assert.equal((await change(tasks)).status, 200);
  const other = await w.save({ name: "Other" });
  assert.deepEqual(failed(await change(other)), refused);
  const wait = (paused: boolean) =>
    w.post("projects/pause", { projectId, role: "tasks", paused }, phone);
  assert.equal((await wait(true)).status, 200);
  assert.equal((await wait(false)).status, 200);
});

test("A task that left the list keeps its agent, and a new author counts at once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = await ownLists(t);
  const project = await w.project({ writers: "team" });
  const list = project.tasks.id!;
  const id = `mylist:${list}:b`;
  const { readOrigin } = w.ducky().services;
  const origin = async () => {
    const found = await readOrigin(id);
    assert.ok(found !== "inside");
    return [found.title, found.standing];
  };
  assert.deepEqual(await origin(), ["Second", "team"]);
  w.write({ id: "a", title: "First" });
  t.mock.timers.tick(301_000);
  assert.deepEqual(await origin(), ["Second", "team"]);
  await w.save({ id: list, revision: 1, writers: "others" });
  assert.deepEqual(await origin(), ["Second", "unknown"]);
  const { outside } = w.ducky();
  assert.equal((await outside.text(id)).title, "Second");
  assert.match((await outside.whyClick([id]))!, /not in the project/);
  await w.save({ id: list, revision: 2, list: "echo Broken >&2; exit 1" });
  await assert.rejects(readOrigin(id));
  await assert.rejects(outside.whyClick([id]), /Nothing was merged/);
});
