import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// The page of a project, with its tasks, agents, pull requests and activity.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, rows, unread, taskChoice } = demo;
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Fix native input focus… · Reviewer").waitFor();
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
  for (const [tab, value] of [
    ["Agents", "Fix native input focus… · Reviewer"],
    ["Pull requests", "Test tab restore on API 35"],
    ["Activity", "Add shortcuts to the… · Implementer"],
    ["Tasks", "Add a shortcut for new tabs"],
  ]) {
    await tabs.getByText(tab).click();
    await map.getByText(value, { exact: true }).waitFor();
  }
  await tabs.getByText("Agents").click();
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
