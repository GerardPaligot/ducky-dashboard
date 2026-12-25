import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// The pages with their addresses, the search and the theme.
await proveDemo(async (demo) => {
  const { page, base, map, nav, button, shot, unread, rows, wide, narrow } =
    demo;
  await page.getByText("Needs attention").first().waitFor();
  await unread
    .getByText("Fix native input focus after restoring a tab")
    .waitFor();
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
    "Attention",
    "Projects",
    "Pull requests",
    "Reviews",
    "Worktrees",
    "Crashes",
    "ANRs",
    "Local projects",
    "Agents",
    "Devices",
    "Updates",
  ];
  assert.deepEqual(await names(nav), pages);
  // The first page after the title of its group.
  assert.equal(
    await nav
      .locator(".label", { hasText: "Delivery" })
      .evaluate((title) => title.nextElementSibling.getAttribute("aria-label")),
    "Pull requests",
  );
  await page.keyboard.press("Control+k");
  const jump = page.getByRole("dialog");
  await jump.getByText("Attention", { exact: true }).waitFor();
  await jump.getByText("Local projects", { exact: true }).waitFor();
  for (const name of ["Connections", "Settings"]) {
    assert.equal(await jump.getByText(name, { exact: true }).count(), 0);
  }
  await page.keyboard.press("Escape");
  await button("Projects").click();
  await page.goto(base + "/?demo#connections");
  await map.getByRole("heading", { name: "Overview" }).waitFor();
  await page.reload();
  await map.getByRole("heading", { name: "Overview" }).waitFor();
  assert.equal(await button("Overview").getAttribute("aria-current"), "page");
  await map.getByText("Running", { exact: true }).first().click();
  await map.getByRole("heading", { name: /^Working/ }).waitFor();
  await button("Overview").click();
  for (const name of ["Pull requests", "Reviews", "ANRs", "Crashes"]) {
    await button(name).click();
    await page.getByRole("heading", { name, exact: true }).waitFor();
  }

  // The top bar is the same on every page. Agents start from their work.
  const bar = ["Search", "Update available", "Light mode"];
  for (const [resize, expected] of [
    [wide, ["Toggle sidebar", ...bar, "Toggle activity"]],
    [narrow, bar],
  ]) {
    await resize();
    const check = async (place) =>
      assert.deepEqual(await names(page.locator("header")), expected, place);
    for (const name of pages) {
      await nav.getByRole("button", { name, exact: true }).click();
      await map.getByRole("heading", { level: 1, name, exact: true }).waitFor();
      await check(name);
    }
    await button("Projects").click();
    await map.getByText("Browser", { exact: true }).click();
    await rows.getByText("Fix native input").waitFor();
    await check("Browser");
  }
});
