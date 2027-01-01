import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// The pages with their addresses, the search and the theme.
await proveDemo(async (demo) => {
  const { page, base, map, nav, button, shot, wide, narrow, fits } = demo;
  const { rows, tabs } = demo;
  assert.equal(await page.title(), "Ducky · Coding agents");
  await map.getByText("Since you left").waitFor();
  await map.getByText("Update tracker blocking rules").waitFor();
  await shot("dark");
  await button("Light mode").click();
  await page.reload();
  await button("Dark mode").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("light");
  await button("Dark mode").click();
  const names = (area) =>
    area
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((b) => b.getAttribute("aria-label") ?? b.innerText.trim()),
      );
  const pages = [
    "Overview",
    "Projects",
    "Pull requests",
    "Reviews",
    "Worktrees",
    "Agents",
    "Teams",
    "Devices",
    "Settings",
    "Updates",
  ];
  // The starred project of the demo is below the page of the projects.
  assert.deepEqual(await names(nav), pages.toSpliced(2, 0, "notes"));
  // The first page after the title of its group.
  assert.equal(
    await nav
      .locator(".label", { hasText: "Delivery" })
      .evaluate((title) => title.nextElementSibling.getAttribute("aria-label")),
    "Pull requests",
  );
  await page.keyboard.press("Control+k");
  const jump = page.getByRole("dialog");
  await jump.getByText("Projects", { exact: true }).waitFor();
  for (const name of ["Attention", "Connections", "Local projects"]) {
    assert.equal(await jump.getByText(name, { exact: true }).count(), 0);
  }
  await page.keyboard.press("Escape");

  // An old link opens the home page. So does a notification, in a page that is open.
  const home = map.getByRole("heading", { level: 1, name: "Overview" });
  for (const hash of ["#connections", "#attention", "#crashes", "#anrs"]) {
    await button("Projects").click();
    await page.goto(base + "/?demo" + hash);
    await home.waitFor();
    await page.reload();
    await home.waitFor();
    assert.equal(await button("Overview").getAttribute("aria-current"), "page");
  }
  for (const hash of ["#attention", "#overview", "#overview"]) {
    await button("Pull requests").click();
    await home.waitFor({ state: "detached" });
    await page.evaluate(
      (data) =>
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data }),
        ),
      { hash },
    );
    await home.waitFor();
  }

  // The parts of the home page, and its tiles, which fill one row.
  const tiles = map.locator(".summaries button");
  const running = tiles.filter({ hasText: "Running" });
  for (const [name, resize] of [
    ["narrow", narrow],
    ["wide", wide],
  ]) {
    await resize();
    assert.deepEqual(
      (await map.locator("section > h2").allInnerTexts()).map((text) =>
        text
          .split("\n")[0]
          .match(/^[A-Za-z ]+/)[0]
          .trim(),
      ),
      [
        "Since you left",
        "Up next",
        "Planned agents",
        "Agents",
        "Pull requests",
      ],
    );
    assert.deepEqual(await tiles.locator(".status").allInnerTexts(), [
      "Running",
      "CI failed",
      "Approved",
    ]);
    await map.getByText(/worktrees to remove/).waitFor();
    assert(await fits(map));
    const row = await map.locator(".summaries").boundingBox();
    const boxes = await tiles.evaluateAll((all) =>
      all.map((el) => el.getBoundingClientRect().toJSON()),
    );
    const near = (a, b) => assert(Math.abs(a - b) <= 2, `${a} and ${b}`);
    near(boxes[0].left, row.x);
    near(boxes[2].right, row.x + row.width);
    for (const [i, box] of boxes.entries()) {
      near(box.top, row.y);
      near(box.height, row.height);
      if (i) near(box.left, boxes[i - 1].right);
      // Nothing in a tile is cut.
      assert(await fits(tiles.nth(i)));
    }
    await shot("home-" + name);

    // The number of the working agents leads to them, on the same page.
    await running.click();
    const top = async (area) => (await area.boundingBox()).y;
    const agents = map.getByRole("heading", { name: /^Agents/ });
    // A high window can show the end of the page before they are at its top.
    const atEnd = await map.evaluate(
      (el) =>
        el.scrollTop > 0 &&
        el.scrollHeight - el.clientHeight - el.scrollTop <= 2,
    );
    if (!atEnd) near(await top(agents), await top(map));
    await shot("home-agents-" + name);
    await home.waitFor();
  }
  for (const name of ["Pull requests", "Reviews"]) {
    await button(name).click();
    await page.getByRole("heading", { name, exact: true }).waitFor();
  }

  // The top bar is the same on every page. Agents start from their work.
  const needs = /^Needs you, \d+ items(, may be incomplete)?$/;
  const bar = ["Search", "Update available", "Light mode", "Needs you"];
  for (const [resize, expected] of [
    [wide, ["Toggle sidebar", ...bar]],
    [narrow, bar],
  ]) {
    await resize();
    const check = async (place) =>
      assert.deepEqual(
        (await names(page.locator("header"))).map((name) =>
          needs.test(name) ? "Needs you" : name,
        ),
        expected,
        place,
      );
    for (const name of pages) {
      await nav.getByRole("button", { name, exact: true }).click();
      await map.getByRole("heading", { level: 1, name, exact: true }).waitFor();
      await check(name);
    }
    await button("Projects").click();
    await map.getByText("Browser", { exact: true }).click();
    await tabs.getByText("Tasks").click();
    await rows.getByText("Fix native input").waitFor();
    await check("Browser");
  }
});
