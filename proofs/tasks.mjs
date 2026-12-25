import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// Both trackers together, where numbers name their repository.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits, preview } = demo;
  await button("My tasks").click();
  await map.getByText("Sync notes between devices").waitFor();
  await map.getByText("Update tracker blocking rules").waitFor();
  assert.equal(await map.getByText("Export a note as Markdown").count(), 0);
  assert.equal(await map.getByText("Keep the cursor after a sync").count(), 0);
  const state = (title) =>
    map.locator(".row.task").filter({ hasText: title }).locator(".task-state");
  for (const [title, text] of [
    ["Sync notes between devices", "Ready"],
    ["Resolve edits made offline", "Blocked by 1 task · Conflicts"],
    ["Update tracker blocking rules", "Ready"],
    ["Audit background sync retries", "Blocked by 2 tasks"],
  ])
    assert.equal(await state(title).innerText(), text);
  // An agent already works on this one.
  assert.equal(await state("Fix native input focus").count(), 0);
  await shot("my-tasks-dark");
  await narrow();
  assert(await state("Audit background sync retries").isVisible());
  assert(await fits(map));
  await shot("my-tasks-mobile");
  await map.getByText("Audit background sync retries").click();
  await dialog.locator(".relation").waitFor();
  await dialog.getByText("Ducky could not check 1 task.").waitFor();
  assert(await fits(dialog));
  await shot("blocked-details-mobile");
  await button("Run with dstack").click();
  await dialog
    .locator(".blocked-by")
    .getByText("Ducky could not check 1 task.")
    .waitFor();
  await page.keyboard.press("Escape");
  await wide();
  // A task opened outside its project shows the comments too.
  await map.getByText("Resolve edits made offline").click();
  await dialog.getByText("1 unresolved comment", { exact: true }).waitFor();
  await shot("linked-comments-dark");
  await page.keyboard.press("Escape");
  await map.getByText("Sync notes between devices").click();
  await button("Run with dstack").click();
  assert.match(await preview.textContent(), /issues\/12 with gh/);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
});
