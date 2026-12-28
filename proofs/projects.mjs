import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// The page of a project, with its tasks, agents and pull requests.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, rows, unread, taskChoice } = demo;
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Fix native input focus… · Reviewer").waitFor();
  await tabs.getByText("Tasks").click();
  // Two clicks from here to the form, which is about the task.
  await rows.getByText("Fix native input").click();
  await button("New agent").click();
  await dialog.getByText("Browser · Asana 1000", { exact: true }).waitFor();
  await dialog
    .getByRole("heading", {
      name: "Fix native input focus after restoring a tab",
    })
    .waitFor();
  assert.equal(await taskChoice.count(), 0);
  await shot("launch-dark");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await rows
    .filter({ hasText: "Fix native input" })
    .getByText("Working", { exact: true })
    .waitFor();
  assert.equal(
    await rows.getByText("Fix native input focus… · Reviewer").count(),
    0,
  );
  await rows
    .filter({ hasText: "Add a shortcut for new tabs" })
    .getByText("Implementer is planned")
    .waitFor();
  await shot("project-dark");
  await button("Light mode").click();
  await shot("project-light");
  for (const [tab, value, row] of [
    ["Team", "Fix native input focus… · Reviewer", ".agent"],
    // A worktree there can have the same title.
    ["Code", "Test tab restore on API 35", ".pull"],
    ["Tasks", "Add a shortcut for new tabs", ".project-task"],
  ]) {
    await tabs.getByText(tab).click();
    await map.locator(row).getByText(value, { exact: true }).waitFor();
  }
  await tabs.getByText("Team").click();
  await map.locator(".cols").getByText("Task", { exact: true }).waitFor();
  assert.equal(await map.getByText("Updated", { exact: true }).count(), 0);
  await map
    .locator(".agent")
    .filter({ hasText: "Fix native input focus… · Reviewer" })
    .getByText("Fix native input focus after restoring a tab")
    .waitFor();
  await shot("agents-light");
  await button("Dark mode").click();
  await shot("agents-dark");
  await narrow();
  assert(await fits(map));
  await wide();
});
