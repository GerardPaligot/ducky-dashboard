import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// The page of a project, with its tasks, agents, pull requests and activity.
await proveDemo(async (demo) => {
  const { map, button, shot, wide, narrow, fits, tabs, rows, unread } = demo;
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Review tab restoration").waitFor();
  assert.equal(await button("New run").count(), 0);
  await button("New agent").waitFor();
  await rows
    .filter({ hasText: "Fix native input" })
    .getByText("Working", { exact: true })
    .waitFor();
  assert.equal(await rows.getByText("Review tab restoration").count(), 0);
  await rows
    .filter({ hasText: "Add a shortcut for new tabs" })
    .getByText("No linked agent")
    .waitFor();
  await shot("project-dark");
  await button("Light mode").click();
  await shot("project-light");
  for (const [tab, value] of [
    ["Agents", "Review tab restoration"],
    ["Pull requests", "Test tab restore on API 35"],
    ["Activity", "Downloads shortcuts"],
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
    .filter({ hasText: "Review tab restoration" })
    .getByText("Fix native input focus after restoring a tab")
    .waitFor();
  await shot("agents-light");
  await button("Dark mode").click();
  await shot("agents-dark");
  await narrow();
  assert(await fits(map));
  await wide();
});
