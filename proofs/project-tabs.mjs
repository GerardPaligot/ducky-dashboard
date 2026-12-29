import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";

// Each tab, its address and what it has, with the board and the Back button.
await proveDemo(async (demo) => {
  const { page, base, map, nav, tabs, button, fits, shot, narrow, wide } = demo;
  const { openLine } = demo;
  const { area, named, board, hash, chosen, enter, height, onOneLine } =
    partsOf(demo);
  const has = {
    Tasks: map.getByRole("heading", { name: /^Not in the plan/ }),
    Team: map.getByRole("heading", { name: /^Bots/ }),
    Workflow: map.getByRole("heading", { name: "Rules from the reviews" }),
    Results: area("Costs"),
    Code: map.getByRole("heading", { name: /^Pull requests/ }),
    Overview: map.getByRole("heading", { name: /^Needs you/ }),
  };
  const addressOf = (name) =>
    "#projects/browser" + (name === "Overview" ? "" : "/" + name.toLowerCase());
  const visit = async (address) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo" + address);
    await tabs.waitFor();
  };
  const onScreen = async (name) => {
    await has[name].first().waitFor();
    assert.match(await chosen.innerText(), new RegExp("^" + name));
    assert.equal(hash(), addressOf(name));
  };

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await resize();
    await visit(addressOf("Overview"));
    await onScreen("Overview");
    assert.deepEqual(
      (await tabs.getByRole("button").allInnerTexts()).map((text) =>
        text.replace(/\s*\d+$/, ""),
      ),
      // It is the project that has crashes.
      [
        ...["Overview", "Tasks", "Team", "Workflow", "Results", "Code"],
        "Crashes",
      ],
    );
    const names = Object.keys(has);
    for (const name of names) {
      await enter(named(name));
      await onScreen(name);
      await onOneLine();
      assert(await fits(map), name);
      await shot(`${name.toLowerCase()}-${size}`);
      // The same after a reload, and from a link.
      await page.reload();
      await onScreen(name);
      await onOneLine();
      await visit(addressOf(name));
      await onScreen(name);
    }
    // Back goes through the tabs, and Forward too.
    await visit(addressOf("Overview"));
    for (const name of ["Team", "Code"]) await named(name).click();
    await onScreen("Code");
    await page.goBack();
    await onScreen("Team");
    await onOneLine();
    await page.goForward();
    await onScreen("Code");
    // Also after another page of Ducky.
    await nav.getByRole("button", { name: "Projects", exact: true }).click();
    await map.locator(".project-cards").waitFor();
    await page.goBack();
    await onScreen("Code");

    // A task is over the tab where it was opened, also after a reload.
    await named("Tasks").click();
    await map.locator(".project-task .task-node button").last().click();
    const task = page.getByRole("dialog");
    await task.waitFor();
    assert.match(hash(), /^#projects\/browser\/tasks\/tasks\/\d+$/);
    const linked = hash().slice(addressOf("Tasks").length);
    await page.reload();
    await task.waitFor();
    await page.keyboard.press("Escape");
    await onScreen("Tasks");
    // One time Back is enough after a task was closed.
    await page.goBack();
    await onScreen("Code");
    // Also after another task took its place.
    await named("Tasks").click();
    await map
      .getByRole("button", { name: /^Audit background sync retries/ })
      .click();
    const before = hash();
    await openLine("Linked tasks");
    await task.locator("button.relation").first().click();
    await page.waitForFunction((old) => location.hash !== old, before);
    await page.keyboard.press("Escape");
    await onScreen("Tasks");
    await page.goBack();
    await onScreen("Code");
    // A link to a task has no tab under it, so closing it stays in the project.
    await page.goto("about:blank");
    await page.goto(base + "/?demo" + addressOf("Tasks") + linked);
    await task.waitFor();
    await page.keyboard.press("Escape");
    await onScreen("Tasks");

    // The board has the number of what needs the owner, and any tab goes back.
    await visit(addressOf("Overview"));
    const count = await board.locator("code").innerText();
    assert.equal(await has.Overview.locator("code").innerText(), count);
    await enter(board);
    await map.locator(".board").waitFor();
    assert.equal(hash(), "#projects/browser/board");
    assert.equal(await chosen.count(), 0);
    assert.equal(
      await map
        .getByRole("heading", { name: /^Needs you/ })
        .locator("code")
        .innerText(),
      count,
    );
    for (const lane of ["Working", "Waiting", "Approved"])
      await map
        .getByRole("heading", { name: new RegExp("^" + lane) })
        .waitFor();
    await onOneLine();
    assert(await fits(map));
    await shot("board-" + size);
    const filter = map.getByRole("searchbox", { name: "Filter" });
    // A task that was opened and closed leaves the filter as it was.
    const words = "Update tracker";
    await filter.fill(words);
    await map
      .getByRole("button", { name: new RegExp("^Ready " + words) })
      .click();
    await task.waitFor();
    await page.keyboard.press("Escape");
    await task.waitFor({ state: "detached" });
    assert.equal(await filter.inputValue(), words);
    assert.equal(hash(), "#projects/browser/board");
    await filter.fill("Nothing has this text");
    await map
      .locator(".board > div > div")
      .first()
      .waitFor({ state: "detached" });
    await page.reload();
    await map.locator(".board > div > div").first().waitFor();
    await named("Overview").click();
    await onScreen("Overview");
    // Show all does the same.
    await enter(button("Show all"));
    await map.locator(".board").waitFor();
    await nav.getByRole("button", { name: "Projects", exact: true }).click();
    await map.locator(".project-cards").waitFor();
    assert.equal(await board.count(), 0);
  }

  // The last tab of a phone is reached with the keyboard, without moving the page.
  await narrow();
  await visit(addressOf("Overview"));
  await named("Overview").focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.match(await chosen.innerText(), /^Crashes/);
  await onOneLine();
  assert(await fits(map));

  // A project without crashes shows its first tab for this address.
  await wide();
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/notes/crashes");
  await has.Overview.waitFor();
  assert.match(await chosen.innerText(), /^Overview/);

  // What went away, and the old address that stays.
  await visit("#projects/browser/workflow");
  await onScreen("Workflow");
  for (const name of ["Activity", "Attention", "Bots", "Worktrees"])
    assert.equal(await named(name).count(), 0, name);
  assert.equal(await button("All projects").count(), 0);
  assert(await height());
});
