import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// The tab of a project shows and removes only its own worktrees, even when another
// project has the same name.
await prove(async ({ page, base, map, dialog, button, tabs, shot }) => {
  const { synthetic, scoped } = await answerProject(page);
  const [first] = synthetic.projects;
  const project = (name, sourceId, task) => ({
    ...first,
    ...{ id: crypto.randomUUID(), name, sourceId },
    tasks: { ...first.tasks, id: task },
  });
  const one = project("Same name", "/work/one", "1");
  const two = project("Same name", "/work/two", "2");
  // Its tasks are others, and its repository is the one of the first.
  const third = project("Third", "/work/one", "3");
  synthetic.projects = [one, two, third];
  const row = (path, digit, more = {}) => ({
    id: path,
    project: "Same name",
    sourceIds: [path.split("/").slice(0, 3).join("/")],
    main: false,
    branch: "topic" + path,
    head: digit.repeat(40),
    group: "safe",
    reason: "inactive",
    removable: true,
    activeAt: "2026-01-31T10:00:00Z",
    files: 0,
    commits: 0,
    agents: [],
    ...more,
  });
  const main = (path) =>
    row(path, "0", { main: true, group: "kept", removable: false });
  let rows = [
    main("/work/one"),
    row("/work/one/a", "a"),
    row("/work/one/b", "b"),
    main("/work/two"),
    row("/work/two/c", "c"),
  ];
  const reads = [];
  const sent = [];
  // A failure, and an answer that waits, when the proof sets them.
  let failure;
  let gate;
  // The same for the check of every project.
  let slow;
  // The last removal. The proof moves it forward.
  let run = null;
  await page.route("**/api/projects/**", (route) => {
    const [, id, more] =
      new URL(route.request().url()).pathname.match(
        /^\/api\/projects\/([^/]+)(\/worktrees)?$/,
      ) ?? [];
    const asked = synthetic.projects.find((p) => p.id === id);
    if (!more) return route.fulfill({ json: { ...scoped, projects: [asked] } });
    reads.push(id);
    const answer = () =>
      failure
        ? route.fulfill({ status: 502, json: { error: failure } })
        : route.fulfill({
            json: {
              worktrees: rows.filter((w) =>
                w.sourceIds.includes(asked.sourceId),
              ),
              errors: [],
            },
          });
    return gate ? gate.push(answer) : answer();
  });
  await page.route("**/api/worktrees", (route) => {
    reads.push("all");
    const json = { worktrees: rows, errors: [] };
    return slow
      ? slow.push(() => route.fulfill({ json }))
      : route.fulfill({ json });
  });
  await page.route("**/api/worktrees/sizes", (route) =>
    route.fulfill({ json: { sizes: {}, measuring: false } }),
  );
  await page.route("**/api/worktrees/run", (route) =>
    route.fulfill({ json: run }),
  );
  await page.route("**/api/worktrees/remove", (route) => {
    const { projectId, worktrees } = route.request().postDataJSON();
    sent.push([projectId, ...worktrees.map((w) => w.id)]);
    run = {
      ...{ id: crypto.randomUUID(), projectId },
      results: worktrees.map((w) => ({ ...w, state: "waiting" })),
    };
    return route.fulfill({ json: run });
  });
  const until = async (check, what) => {
    for (let i = 0; !check(); i++) {
      assert(i < 100, what);
      await page.waitForTimeout(50);
    }
  };
  const tab = tabs.getByRole("button", { name: /^Worktrees/ });
  const visit = async ({ id }) => {
    await page.evaluate((hash) => (location.hash = hash), "#projects/" + id);
    await tab.waitFor();
  };

  // Nothing is checked before the tab opens.
  await page.goto(base + "/#projects/" + one.id);
  await tab.waitFor();
  assert.deepEqual(
    (await tabs.getByRole("button").allInnerTexts())
      .slice(-3)
      .map((text) => text.replace(/\s*\d+$/, "")),
    ["Pull requests", "Worktrees", "Activity"],
  );
  await page.waitForTimeout(300);
  assert.deepEqual(reads, []);
  assert.equal(await tab.innerText(), "Worktrees");
  gate = [];
  await tab.click();
  await map.getByText("Checking worktrees…").waitFor();
  assert.equal(await tab.innerText(), "Worktrees");
  await until(() => gate.length, "The tab did not ask.");
  gate.shift()();
  gate = undefined;
  await map.getByText("topic/work/one/a").waitFor();
  assert.match(await tab.innerText(), /^Worktrees\s*2$/);
  assert.deepEqual(reads, [one.id]);
  assert.equal(await map.locator(".worktree b").count(), 3);
  assert.equal(await map.getByText("Same name ·").count(), 0);
  await map.getByText("These worktrees are shared with Third").waitFor();

  // A failure gives its reason, and the last list stays.
  failure = "Git could not list its worktrees. Check its folder.";
  await button("Refresh").click();
  await map.getByRole("alert").getByText(failure).waitFor();
  await map.getByText("Showing the last check.").waitFor();
  await map.getByText("topic/work/one/a").waitFor();
  assert.match(await tab.innerText(), /2$/);
  await shot("failed");
  failure = undefined;
  await button("Retry").click();
  await map.getByRole("alert").waitFor({ state: "detached" });

  // The last list is there at once, while Ducky checks again.
  await tabs.getByRole("button", { name: /^Agents/ }).click();
  gate = [];
  const before = reads.length;
  await tab.click();
  await map.getByText("topic/work/one/a").waitFor();
  await until(() => gate.length, "The tab did not check again.");
  assert.deepEqual(reads.slice(before), [one.id]);
  for (const answer of gate) await answer();
  gate = undefined;

  // The other projects do not share the selection, even with the same worktrees.
  await map.getByLabel("topic/work/one/a").check();
  await button("Remove 1 worktree").waitFor();
  for (const other of [two, third]) {
    await visit(other);
    await tab.click();
    await map.getByRole("checkbox").first().waitFor();
    assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);
    assert.equal(await map.locator(".selection").count(), 0);
  }
  await visit(two);
  await tab.click();
  await map.getByText("topic/work/two/c").waitFor();
  assert.equal(await map.getByText("/work/one").count(), 0);
  assert.equal(await map.getByText("are shared with").count(), 0);
  await map.getByLabel("topic/work/two/c").check();
  await button("Worktrees").click();
  await map.getByText("topic/work/one/a").waitFor();
  assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);

  // A check of every project that began before the one of the tab does not replace it.
  await visit(two);
  slow = [];
  await button("Worktrees").click();
  await until(() => slow.length, "The page did not ask.");
  const safe = rows;
  rows = rows.map((w) =>
    w.id === "/work/two/c" ? { ...w, group: "active", removable: false } : w,
  );
  await visit(two);
  await tab.click();
  await map.getByRole("heading", { name: /^In progress/ }).waitFor();
  await slow.shift()();
  slow = undefined;
  await page.waitForTimeout(300);
  await map.getByRole("heading", { name: /^In progress/ }).waitFor();
  assert.match(await tab.innerText(), /0$/);
  rows = safe;
  await button("Refresh").click();
  await button("Clean up 1").waitFor();

  // A later one does, before the tab checks again.
  rows = rows.map((w) =>
    w.id === "/work/two/c" ? { ...w, group: "active", removable: false } : w,
  );
  await button("Worktrees").click();
  await map.getByRole("heading", { name: /^In progress/ }).waitFor();
  gate = [];
  await visit(two);
  assert.match(await tab.innerText(), /0$/);
  await tab.click();
  await until(() => gate.length, "The tab did not check again.");
  await map.getByRole("heading", { name: /^In progress/ }).waitFor();
  rows = safe;
  for (const answer of gate) await answer();
  gate = undefined;
  await button("Clean up 1").waitFor();

  // Its own clean-up, whose result stays in the project.
  await visit(one);
  assert.match(await tab.innerText(), /2$/);
  await tab.click();
  await button("Clean up 2").click();
  assert.equal(await dialog.locator(".row").count(), 2);
  await button("Remove 2 worktrees").click();
  await map.getByRole("heading", { name: /^Removing/ }).waitFor();
  await shot("removing");

  const reason =
    "Ducky is still removing worktrees from Same name. Wait until it is done.";
  await visit(two);
  await tab.click();
  await map.getByText(reason).first().waitFor();
  assert(await button("Clean up 1").isDisabled());
  assert(await button("Remove 1 worktree").isDisabled());
  assert.equal(
    await map.getByRole("heading", { name: /^Removing/ }).count(),
    0,
  );
  await shot("busy");
  // Also when nothing is safe or selected.
  rows = rows.map((w) =>
    w.id === "/work/two/c" ? { ...w, group: "missing" } : w,
  );
  await button("Refresh").click();
  await map.getByRole("heading", { name: /^Folder missing/ }).waitFor();
  await button("Clear selection").click();
  await map.getByText(reason).waitFor();
  assert(await map.getByLabel("topic/work/two/c").isDisabled());
  rows = safe;
  await button("Worktrees").click();
  await map.getByText(reason).waitFor();
  assert(await button("Clean up 3").isDisabled());
  assert.equal(
    await map.getByRole("heading", { name: /^Removing/ }).count(),
    0,
  );

  const gone = ["/work/one/a", "/work/one/b"];
  assert.deepEqual(sent, [[one.id, ...gone]]);
  rows = rows.filter((w) => !gone.includes(w.id));
  run = {
    ...run,
    results: run.results.map((r) => ({ ...r, state: "removed", freed: 5e8 })),
  };
  await page.getByText("2 of 2 worktrees removed").waitFor();
  await button("Clean up 1").waitFor();
  assert.equal(await map.getByText("topic/work/one/a").count(), 0);
  // Before the next check of the project.
  gate = [];
  await visit(one);
  assert.match(await tab.innerText(), /0$/);
  await tab.click();
  await map.getByText("About 1 GB freed.").waitFor();
  assert.equal(await map.getByText("Removed", { exact: true }).count(), 2);
  await map.getByText("no worktree other than its main checkout").waitFor();
  assert.equal(await map.getByText("topic/work/one/a").count(), 1);
  await shot("result");
  for (const answer of gate) await answer();
  gate = undefined;
  // Ducky keeps it, so it is also in the tab of a page that opens later.
  await page.reload();
  await tab.click();
  await map.getByText("About 1 GB freed.").waitFor();
  await page.evaluate(() => (location.hash = "#worktrees"));
  await button("Clean up 1").waitFor();
  assert.equal(await map.getByRole("heading", { name: /^Result/ }).count(), 0);
  assert.equal(sent.length, 1);
});

await proveDemo(async (demo) => {
  const { map, dialog, page, button, shot, tabs, wide, narrow, fits } = demo;
  const tab = tabs.getByRole("button", { name: /^Worktrees/ });
  const enter = async (name) => {
    await button("Projects").click();
    await map.locator(".project-list").filter({ hasText: name }).click();
    await tab.click();
  };
  const names = () => map.locator(".worktree b").allInnerTexts();
  await enter("Browser");
  await button("Clean up 2").waitFor();
  assert.match(await tab.innerText(), /2$/);
  const android = await names();
  assert.equal(android.length, 12);
  await shot("tab-dark");
  // The name of the project is on no row, so it does not match all of them.
  const filter = tabs.getByRole("searchbox");
  for (const [text, count] of [
    ["tab-colors", 1],
    ["folder missing", 2],
    ["show progress", 1],
    ["#8431", 1],
    ["/work/old", 2],
    ["false", 0],
  ]) {
    await filter.fill(text);
    assert.equal((await names()).length, count, text);
  }
  await filter.clear();
  await narrow();
  assert(await fits(map));
  await shot("tab-mobile");
  await wide();

  await enter("notes");
  await button("Clean up 2").waitFor();
  const notes = await names();
  assert.deepEqual(
    notes.filter((name) => android.includes(name)),
    [],
  );
  await map.getByLabel("Select all · Safe to remove").check();
  await button("Remove 2 worktrees").click();
  await dialog.getByText("Remove 2 worktrees?").waitFor();
  await page.keyboard.press("Escape");
  await button("Clear selection").click();
  await button("Clean up 2").click();
  assert.equal(await dialog.locator(".row").count(), 2);
  await shot("clean-up-dark");
  await button("Remove 2 worktrees").click();
  await page.getByText("Demo · 2 of 2 worktrees removed").waitFor();
  await map.getByText("About 508 MB freed.").waitFor();
  await tabs.waitFor();
  await shot("result-dark");
  await button("Light mode").click();
  await shot("result-light");

  // Paseo is the only tool of this project.
  await button("Simulate: Paseo does not answer").click();
  await map.getByRole("alert").getByText("could not check Paseo").waitFor();
  await map.getByText("import-from-html").waitFor();
  await button("Simulate: Paseo answers again").click();
  await map.getByRole("alert").waitFor({ state: "detached" });

  await enter("recipes");
  await map.getByText("no worktree other than its main checkout").waitFor();
  await shot("only-main-light");
  await enter("Browser");
  await button("Clean up 2").waitFor();
  assert.deepEqual(await names(), android);
});
