import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";

// The tab of a project shows and removes only its own worktrees, even when another
// project has the same name.
await prove(async ({ page, base, map, button, tabs, shot }) => {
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
    title: "topic" + path,
    project: "Same name",
    sourceIds: [path.split("/").slice(0, 3).join("/")],
    main: false,
    branch: "topic" + path,
    head: digit.repeat(40),
    group: "safe",
    kept: false,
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
  // The same for the check of every project, and what it lacks.
  let slow;
  let errors = [];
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
    const json = { worktrees: rows, errors };
    return slow
      ? slow.push(() => route.fulfill({ json }))
      : route.fulfill({ json });
  });
  await page.route("**/api/worktrees/sizes*", (route) =>
    route.fulfill({ json: { sizes: {}, measuring: false } }),
  );
  await page.route("**/api/worktrees/run", (route) =>
    route.fulfill({ json: run }),
  );
  await page.route("**/api/worktrees/keep", (route) => {
    const { id, kept } = route.request().postDataJSON();
    rows = rows.map((w) => (w.id === id ? { ...w, kept } : w));
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/worktrees/dismiss", (route) => {
    run = null;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/worktrees/remove", (route) => {
    const { place, worktrees } = route.request().postDataJSON();
    sent.push([place, ...worktrees.map((w) => w.id)]);
    run = {
      ...{ id: crypto.randomUUID(), place },
      results: worktrees.map((worktree, i) => ({
        worktree,
        state: i ? "waiting" : "removing",
      })),
    };
    return route.fulfill({ json: run });
  });
  const until = async (check, what) => {
    for (let i = 0; !check(); i++) {
      assert(i < 100, what);
      await page.waitForTimeout(50);
    }
  };
  const section = (name) =>
    map.getByRole("heading", { name: new RegExp("^" + name) });
  const has = (name, count) =>
    section(name)
      .locator("code")
      .getByText(String(count), { exact: true })
      .waitFor();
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
  await map.getByLabel("topic/work/one/a", { exact: true }).waitFor();
  assert.match(await tab.innerText(), /^Worktrees\s*2$/);
  assert.deepEqual(reads, [one.id]);
  assert.equal(await map.locator(".worktree b").count(), 3);
  assert.equal(await map.getByText("Same name ·").count(), 0);
  await has("Ready to clean", 2);
  await has("Needs a look", 0);
  await has("In use", 1);
  await map.getByText("These worktrees are shared with Third").waitFor();

  // A failure gives its reason, and the last list stays.
  failure = "Git could not list its worktrees. Check its folder.";
  await button("Refresh").click();
  await map.getByRole("alert").getByText(failure).waitFor();
  await map.getByText("Showing the last check.").waitFor();
  await map.getByLabel("topic/work/one/a", { exact: true }).waitFor();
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
  await map.getByLabel("topic/work/one/a", { exact: true }).waitFor();
  await until(() => gate.length, "The tab did not check again.");
  assert.deepEqual(reads.slice(before), [one.id]);
  for (const answer of gate) await answer();
  gate = undefined;

  // Keep counts on the tab and on the page, without another check.
  const checks = reads.length;
  await button("Keep · topic/work/one/a").click();
  await has("In use", 2);
  assert.match(await tab.innerText(), /1$/);
  await section("In use").click();
  await button("Stop keeping · topic/work/one/a").click();
  await has("Ready to clean", 2);
  assert.match(await tab.innerText(), /2$/);
  assert.equal(reads.length, checks);

  // The other projects do not share the selection, even with the same worktrees.
  const checked = map.getByRole("checkbox", { checked: true });
  await map.getByLabel("topic/work/one/a", { exact: true }).check();
  await button("Clean up 1 worktree").waitFor();
  for (const other of [two, third]) {
    await visit(other);
    await tab.click();
    await map.getByRole("checkbox").first().waitFor();
    assert.equal(await checked.count(), 0);
    assert.equal(await map.locator(".confirm").count(), 0);
  }
  await visit(two);
  await tab.click();
  await map.getByLabel("topic/work/two/c", { exact: true }).check();
  assert.equal(await map.getByText("/work/one").count(), 0);
  assert.equal(await map.getByText("are shared with").count(), 0);
  await button("Worktrees").click();
  await map.getByLabel("topic/work/one/a", { exact: true }).waitFor();
  assert.equal(await checked.count(), 0);

  // A check of every project that began before the one of the tab does not replace it.
  await visit(two);
  slow = [];
  await button("Worktrees").click();
  await until(() => slow.length, "The page did not ask.");
  const safe = rows;
  const used = rows.map((w) =>
    w.id === "/work/two/c" ? { ...w, group: "active", removable: false } : w,
  );
  rows = used;
  await visit(two);
  await tab.click();
  await has("In use", 2);
  await slow.shift()();
  slow = undefined;
  await page.waitForTimeout(300);
  await has("In use", 2);
  assert.match(await tab.innerText(), /0$/);
  await map.getByText("No worktree is ready to clean.").waitFor();
  rows = safe;
  await button("Refresh").click();
  await has("Ready to clean", 1);

  // A later one does, before the tab checks again, with what it lacks there.
  rows = used;
  errors = ["one", "two"].map((name) => ({
    ...{ project: "Same name", sourceIds: ["/work/" + name] },
    reason: `Proof for ${name}.`,
  }));
  await button("Worktrees").click();
  await has("In use", 3);
  gate = [];
  await visit(two);
  assert.match(await tab.innerText(), /0$/);
  await tab.click();
  await until(() => gate.length, "The tab did not check again.");
  await has("In use", 2);
  await map.getByText("Proof for two.").waitFor();
  assert.equal(await map.getByText("Proof for one.").count(), 0);
  errors = [];
  rows = safe;
  for (const answer of gate) await answer();
  gate = undefined;
  await has("Ready to clean", 1);

  // Its own cleanup, whose result stays in the project.
  await visit(one);
  assert.match(await tab.innerText(), /2$/);
  await tab.click();
  await map.getByText("Select all 2").click();
  await button("Clean up 2 worktrees").click();
  await map.getByText("Removing 1 of 2…").waitFor();
  assert.match(await tab.innerText(), /2$/);
  await shot("removing");
  // The number follows each removal.
  rows = rows.filter((w) => w.id !== "/work/one/a");
  run = {
    ...run,
    results: [
      { ...run.results[0], state: "removed", freed: 5e8 },
      { ...run.results[1], state: "removing" },
    ],
  };
  await later(map.locator("b").getByText("topic/work/one/a"), {
    state: "hidden",
  });
  await map.getByText("Removing 2 of 2…").waitFor();
  assert.match(await tab.innerText(), /1$/);

  const reason =
    "Ducky is still removing worktrees from Same name. Wait until it is done.";
  const all = map.getByRole("checkbox", { name: /^Select all/ });
  await visit(two);
  await tab.click();
  await map.getByText(reason).waitFor();
  assert(await all.isDisabled());
  assert(
    await map.getByLabel("topic/work/two/c", { exact: true }).isDisabled(),
  );
  assert.equal(await map.getByText(/^Removing \d/).count(), 0);
  await shot("busy");
  await button("Worktrees").click();
  await map.getByText(reason).waitFor();
  assert(await all.isDisabled());

  const gone = ["/work/one/a", "/work/one/b"];
  assert.deepEqual(sent, [[{ projectId: one.id }, ...gone]]);
  rows = rows.filter((w) => !gone.includes(w.id));
  run = {
    ...run,
    results: run.results.map((r) => ({ ...r, state: "removed", freed: 5e8 })),
  };
  await later(page.getByText("2 of 2 worktrees removed"));
  await has("Ready to clean", 1);
  assert(await all.isEnabled());
  assert.equal(await map.getByText("topic/work/one/a").count(), 0);
  // Before the next check of the project.
  gate = [];
  await visit(one);
  assert.match(await tab.innerText(), /0$/);
  await tab.click();
  await map
    .getByText("2 worktrees removed, 0 stayed. About 1 GB freed.")
    .waitFor();
  // Only the main checkout still has a row.
  assert.equal(await map.locator(".row.worktree").count(), 1);
  assert.equal(await map.locator(".cleanup li").count(), 2);
  await map.getByText("no worktree other than its main checkout").waitFor();
  await shot("result");
  for (const answer of gate) await answer();
  gate = undefined;
  // Ducky keeps it, so it is also in the tab of a page that opens later, and the page
  // Worktrees says where it is.
  await page.goto("about:blank");
  await page.goto(base + "/#worktrees");
  await map
    .getByText("in Same name, in its tab Worktrees.", { exact: false })
    .waitFor();
  assert.equal(await map.getByText("About 1 GB freed.").count(), 0);
  await button("Open it").click();
  await tab.click();
  await map.getByText("About 1 GB freed.").waitFor();
  // Every one was removed, so the line does not wait for the owner in another tab.
  await tabs.getByRole("button", { name: /^Agents/ }).click();
  await until(() => !run, "The page did not dismiss it.");
  await tab.click();
  await map.getByText("no worktree other than its main checkout").waitFor();
  assert.equal(await map.getByText("About 1 GB freed.").count(), 0);
  assert.equal(sent.length, 1);
});

await proveDemo(async (demo) => {
  const { map, page, button, shot, tabs, wide, narrow, fits } = demo;
  const tab = tabs.getByRole("button", { name: /^Worktrees/ });
  const heading = (title) =>
    map.getByRole("heading", { name: new RegExp("^" + title) });
  const enter = async (name) => {
    await button("Projects").click();
    await map.locator(".project-card").filter({ hasText: name }).click();
    await tab.click();
  };
  const names = () => map.locator(".worktree b").allInnerTexts();
  await enter("Browser");
  await map.getByText("Select all 2").waitFor();
  assert.match(await tab.innerText(), /2$/);
  const android = await names();
  assert.equal(android.length, 14);
  await shot("tab-dark");
  // The name of the project is on no row, so it does not match all of them.
  const filter = tabs.getByRole("searchbox");
  for (const [text, count] of [
    ["tab-colors", 1],
    ["ready to clean", 2],
    ["show progress", 1],
    ["#8431", 1],
    ["/work/old", 2],
    ["false", 0],
  ]) {
    await filter.fill(text);
    assert.equal((await names()).length, count, text);
  }
  await filter.clear();
  await heading("In use").click();
  await button("Stop keeping · try/reader-mode").click();
  await map.getByText("Select all 3").click();
  await narrow();
  assert(await fits(map));
  await shot("tab-mobile");
  await wide();
  await button("Clear").click();
  await button("Keep · try/reader-mode").click();
  await map.getByText("Select all 2").waitFor();
  await page.getByText("Demo · Kept. Find it under In use.").waitFor();

  await enter("notes");
  await map.getByText("Select all 2").click();
  await shot("selected-dark");
  await button("Clean up 2 worktrees").click();
  await later(page.getByText("Demo · 2 of 2 worktrees removed"));
  await map
    .getByText("2 worktrees removed, 0 stayed. About 508 MB freed.")
    .waitFor();
  await tabs.waitFor();
  await shot("result-dark");
  await button("Light mode").click();
  await shot("result-light");

  // Paseo is the only tool of this project.
  await button("Simulate: Paseo does not answer").click();
  await map.getByRole("alert").getByText("could not check Paseo").waitFor();
  await heading("Needs a look").click();
  await map.getByText("import-from-html", { exact: true }).first().waitFor();
  await button("Simulate: Paseo answers again").click();
  await map.getByRole("alert").waitFor({ state: "detached" });

  // The reviewers of a workflow are in the worktree of the pull request. The one that
  // could not be there has its own.
  await enter("recipes");
  await map.getByText("No worktree is ready to clean.").waitFor();
  await heading("In use").click();
  const row = (name) =>
    map.locator(".row.worktree").filter({ hasText: "/" + name });
  const agentsIn = async (name) => {
    await row(name).getByText("Details", { exact: true }).click();
    return row(name).locator("dd").getByRole("button").allInnerTexts();
  };
  assert.deepEqual(await agentsIn("recipes-42-code"), [
    "#32 · Cook",
    "#32 · Taster",
    "#32 · Stopwatch",
  ]);
  await row("recipes-42-code").getByText("An agent is working").waitFor();
  assert.deepEqual(await agentsIn("recipes-43-code"), [
    "#33 · Cook",
    "#33 · Taster",
  ]);
  assert.deepEqual(await agentsIn("recipes-43-review-2"), ["#33 · Stopwatch"]);
  await shot("reviewers-light");
  await enter("Browser");
  await map.getByText("Select all 2").waitFor();
  assert.deepEqual(await names(), android);
});
