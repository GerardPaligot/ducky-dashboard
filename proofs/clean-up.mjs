import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";

const onScreen = (nav) =>
  nav.locator("[aria-current=page]").getAttribute("aria-label");

// The demo of a cleanup: choose, keep, confirm once, and read the result in the list.
// A completed task opens the same list with only its own worktrees, in its project.
await proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, tabs } = demo;
  const { shot, wide, narrow, fits } = demo;
  const section = (title) =>
    map.locator(".section").filter({
      has: page.getByRole("heading", { name: new RegExp("^" + title) }),
    });
  const heading = (title) =>
    map.getByRole("heading", { name: new RegExp("^" + title) });
  const row = (path) =>
    map.locator(".row.worktree").filter({ hasText: "/work/" + path });
  const shows = (...numbers) =>
    Promise.all(
      ["Ready to clean", "Needs a look", "In use"].map((title, i) =>
        heading(title)
          .locator("code")
          .getByText(String(numbers[i]), { exact: true })
          .waitFor(),
      ),
    );
  const all = map.getByRole("checkbox", { name: /^Select all/ });
  const bar = map.locator(".confirm");
  const title = "Keep the cursor after a sync";

  await button("Worktrees").click();
  await page.reload();
  await shows(5, 6, 28);
  assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);
  // Measured after the list.
  await row("worktrees/notes-search").getByText("96 MB").waitFor();
  await shot("list-dark");
  await heading("Needs a look").click();
  await heading("In use").click();
  for (const text of [
    "Android · 3 files are not committed and 2 commits are not on GitHub. Commit and push them, or discard them if you do not need them.",
    "Android · Git could not read it. Run git status there to see why.",
    "Notes · Its pull request #16 is open.",
    "Android · An agent is working there.",
    "Android · Kept by you",
    "No branch · 6666666",
  ])
    await map.getByText(text).waitFor();
  // Measured only because the section is open.
  await row("worktrees/android-privacy").getByText("3.1 GB").waitFor();
  const focus = row("worktrees/android-input-focus");
  await focus.getByText("Details", { exact: true }).click();
  await focus.getByText("Restore focus on reopen").click();
  await dialog.getByText("Restore focus on reopen").first().waitFor();
  await page.keyboard.press("Escape");
  await focus.getByText("Details", { exact: true }).click();

  await button("Stop keeping · try/reader-mode").click();
  await page
    .getByText("Demo · Not kept any more. Find it under Ready to clean.")
    .waitFor();
  await shows(6, 6, 27);
  await button("Keep · Compare two ways to search in notes").click();
  await page.getByText("Demo · Kept. Find it under In use.").waitFor();
  await shows(5, 6, 28);

  await all.check();
  await map.getByLabel("perf/startup-trace").check();
  await bar.getByText("6 selected · 12 GB").waitFor();
  await bar
    .getByText(/deleted.*Paseo and Orca close.*branches stay\./)
    .waitFor();
  await row("worktrees/notes-cursor")
    .first()
    .getByText("Details", { exact: true })
    .click();
  await map.evaluate((el) => el.scrollTo(0, 0));
  await shot("selected-dark");
  await narrow();
  assert(await fits(map));
  await shot("selected-mobile");
  await section("Needs a look").evaluate((el) => el.scrollIntoView());
  await shot("needs-a-look-mobile");
  await wide();
  // One that was used lately waits for its own click.
  const recent = map.getByLabel("Repair the test of the address bar", {
    exact: true,
  });
  assert(!(await recent.isChecked()));
  // The other one is the reading folder.
  assert.equal(await section("In use").getByRole("checkbox").count(), 2);
  await row("worktrees/android-flaky-test")
    .getByText("Nothing to lose, but used in the last 7 days. Last used on")
    .waitFor();
  await recent.check();
  await bar.getByText("7 selected · 14 GB").waitFor();
  await bar
    .getByText("1 is from In use, because it was used in the last 7 days.")
    .waitFor();
  await shot("recent-dark");
  await button("Light mode").click();
  await shot("recent-light");
  await button("Dark mode").click();
  await narrow();
  assert(await fits(map));
  await row("worktrees/android-flaky-test").evaluate((el) =>
    el.scrollIntoView({ block: "center" }),
  );
  await shot("recent-mobile");
  await wide();
  await button("Clean up 7 worktrees").dblclick();
  assert.equal(await dialog.count(), 0);
  await bar.getByText("Removing 1 of 7…").waitFor();
  await map.evaluate((el) => el.scrollTo(0, 0));
  await shot("removing-dark");
  await later(page.getByText("Demo · 6 of 7 worktrees removed"));
  await map
    .getByText("6 worktrees removed, 1 stayed. About 11 GB freed.")
    .waitFor();
  await row("worktrees/android-tab-colors")
    .getByText("Android · It has a new file that is not committed.")
    .waitFor();
  // Only the one that stayed still has a row.
  for (const path of ["worktrees/android-downloads", "old/android-startup"])
    assert.equal(await row(path).count(), 0);
  assert.equal(await recent.count(), 0);
  assert.equal(await map.getByText("Not removed", { exact: true }).count(), 1);
  await section("Ready to clean")
    .getByText("No worktree is ready to clean.")
    .waitFor();
  await shows(0, 5, 27);
  await map.evaluate((el) => el.scrollTo(0, 0));
  await shot("result-dark");
  await map.getByText("Show the removed worktrees").click();
  assert.equal(await map.locator(".cleanup li").count(), 6);
  await narrow();
  assert(await fits(map));
  await shot("result-mobile");
  await wide();
  await button("Light mode").click();
  await shot("result-light");
  await button("Dismiss").click();
  // The one that stayed is now in use.
  await shows(0, 5, 28);
  await page.reload();
  await all.check();
  await bar.getByText("5 selected · 9.4 GB").waitFor();
  await shot("selected-light");
  await narrow();
  await shot("selected-mobile-light");
  await wide();
  await button("Dark mode").click();

  // From a completed task, and back.
  const openTask = async () => {
    await button("Projects").click();
    await map
      .getByRole("button", { name: /^notes/ })
      .first()
      .click();
    await map.getByRole("button", { name: /^Tasks/ }).click();
    await map.getByRole("button", { name: /^Completed \d/ }).click();
    await map.getByText(title, { exact: true }).click();
  };
  await openTask();
  await button("Remove its worktrees").waitFor();
  await shot("task-dark");
  await button("Remove its worktrees").click();
  const own = "Only the worktrees of the task " + title;
  const onTask = async () => {
    await map.getByText(own).waitFor();
    await dialog.waitFor({ state: "detached" });
    await shows(1, 1, 0);
    assert(await map.getByLabel(title, { exact: true }).isChecked());
    await button("Clean up 1 worktree").waitFor();
    await bar.getByText(/Everything in this folder is deleted/).waitFor();
  };
  const task = "#projects/notes/code/worktrees/task/example%2Fnotes%239";
  const inNotes = async (address) => {
    assert(page.url().endsWith(address), page.url());
    await map.getByRole("heading", { name: "notes", level: 1 }).waitFor();
    assert.notEqual(await onScreen(nav), "Worktrees");
  };
  await onTask();
  await inNotes(task);
  await page.goBack();
  await dialog.getByRole("heading", { name: title }).waitFor();
  await page.goForward();
  await onTask();
  await page.reload();
  await onTask();
  await inNotes(task);
  // What the owner clears stays cleared.
  await map.getByLabel(title, { exact: true }).uncheck();
  await heading("Needs a look").click();
  await map.getByText("4 commits are not on GitHub.").waitFor();
  assert.equal(await bar.count(), 0);
  await map.getByLabel(title, { exact: true }).check();
  await shot("task-view-dark");
  await narrow();
  assert(await fits(map));
  await shot("task-view-mobile");
  await wide();
  // A filter of one list is not in the next one.
  const filter = map
    .getByRole("region", { name: "Worktrees", exact: true })
    .getByRole("searchbox");
  await filter.fill("nothing has this");
  await button("Show all").click();
  const allNotes = async () => {
    await shows(2, 2, 4);
    await inNotes("#projects/notes/code");
    assert.equal(await map.getByText(own).count(), 0);
    assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);
    assert.equal(await bar.count(), 0);
  };
  await allNotes();
  assert.equal(await row("worktrees/android-downloads").count(), 0);
  await page.reload();
  await allNotes();
  // What needs the owner is in another tab, and Back returns to this one.
  await page
    .getByRole("complementary", { name: "Needs you" })
    .getByRole("button", { name: /^Show all/ })
    .first()
    .click();
  await map.locator(".board").waitFor();
  await page.goBack();
  await allNotes();
  // It took the place of the list of the task.
  await page.goBack();
  await dialog.getByRole("heading", { name: title }).waitFor();

  // The tab and the menu give a full list, and so does a task that cannot exist.
  await button("Remove its worktrees").click();
  await onTask();
  // A task over the list leaves it as it was.
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox", { name: "Search" }).fill("Sync notes");
  await dialog
    .locator(".row")
    .filter({ has: page.locator("code").getByText("Task", { exact: true }) })
    .first()
    .click();
  await dialog.getByRole("heading", { name: /^Sync notes/ }).waitFor();
  assert(page.url().includes("#projects/notes/code/tasks/"), page.url());
  await page.keyboard.press("Escape");
  await onTask();
  await inNotes(task);
  await tabs.getByRole("button", { name: /^Code/ }).click();
  await allNotes();
  await page.evaluate(
    () => (location.hash = "#projects/notes/code/worktrees/task/%zz"),
  );
  await shows(2, 2, 4);
  assert.equal(await button("Show all").count(), 0);
  await nav.getByRole("button", { name: "Worktrees", exact: true }).click();
  await shows(5, 6, 28);
  await page.evaluate(() => (location.hash = "#worktrees/task/%zz"));
  await shows(5, 6, 28);
  assert.equal(await button("Show all").count(), 0);

  // Its result is in its own view.
  await openTask();
  await button("Remove its worktrees").click();
  await onTask();
  await button("Clean up 1 worktree").click();
  await button("Show all").click();
  await map
    .getByText("still removing worktrees from the list of a task")
    .waitFor();
  assert(await all.isDisabled());
  await later(page.getByText("Demo · 1 of 1 worktree removed"));
  await shows(1, 2, 4);
  await inNotes("#projects/notes/code");
  assert(await all.isEnabled());
  await openTask();
  await dialog.getByRole("heading", { name: title }).waitFor();
  assert.equal(await button("Remove its worktrees").count(), 0);
  await page.evaluate((address) => (location.hash = address), task);
  await map
    .getByText("1 worktree removed, 0 stayed. About 412 MB freed.")
    .waitFor();
  await button("Dismiss").click();
  await shows(0, 1, 0);

  // The line of the home page opens this one, with nothing selected.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await map.getByText("4 worktrees to remove · 9 GB").waitFor();
  await shot("overview-dark");
  await narrow();
  assert(await fits(map));
  await shot("overview-mobile");
  await wide();
  await button("Clean up").click();
  await shows(4, 6, 28);
  assert(page.url().endsWith("#worktrees"));
  assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);
  // One that the owner keeps leaves the line.
  await button("Keep · Compare two ways to search in notes").click();
  await shows(3, 6, 29);
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await map.getByText("3 worktrees to remove · 8.9 GB").waitFor();
});

// A paired phone can do the same as the Mac.
await prove(async (tools) => {
  const { page, base, map, button, narrow, fits, shot } = tools;
  await page.route("https://phone.test/**", async (route) =>
    route.fulfill({
      response: await route.fetch({
        url: base + new URL(route.request().url()).pathname,
        headers: { host: new URL(base).host },
      }),
    }),
  );
  await narrow();
  await page.goto(
    "https://phone.test/?demo#projects/notes/tasks/example%2Fnotes%239",
  );
  await button("Remove its worktrees").click();
  await button("Clean up 1 worktree").waitFor();
  const own = map.getByText("Only the worktrees of the task");
  await own.waitFor();
  const inNotes = () => {
    assert(page.url().includes("#projects/notes/code"), page.url());
  };
  inNotes();
  assert(await fits(map));
  await shot("task-list-mobile");
  await button("Show all").click();
  await map.getByText("Select all 2").waitFor();
  assert.equal(await own.count(), 0);
  inNotes();
  assert(await fits(map));
  await shot("project-list-mobile");
  await page.goBack();
  await button("Remove its worktrees").click();
  await own.waitFor();
  await page.reload();
  await own.waitFor();
  inNotes();
  await button("Clean up 1 worktree").click();
  await later(page.getByText("Demo · 1 of 1 worktree removed"));
  await map.getByText("About 412 MB freed.").waitFor();
  inNotes();
  assert(await fits(map));
});
