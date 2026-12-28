import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// The tasks of both trackers, in their project and outside it.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, rows } = demo;
  const { wide, narrow, fits, openTask, readPrompt } = demo;
  const { newAgent, openLine, openMore } = demo;
  const state = (title) =>
    rows.filter({ hasText: title }).locator(".task-state");
  await page.goto(base + "/?demo#projects/notes/tasks");
  for (const [title, text] of [
    ["Sync notes between devices", "Ready"],
    ["Resolve edits made offline", "Blocked by 1 task · Conflicts"],
  ])
    assert.equal(await state(title).innerText(), text);
  await shot("issues-dark");
  await page.goto(base + "/?demo#projects/browser/tasks");
  // They are in the plan until the owner refuses it.
  await rows.filter({ hasText: "Fix native input focus" }).waitFor();
  assert.equal(await rows.filter({ hasText: "Update tracker" }).count(), 0);
  await button("Refuse").click();
  await button("Refuse plan").click();
  await rows.filter({ hasText: "Update tracker" }).waitFor();
  for (const [title, text] of [
    ["Update tracker blocking rules", "Ready"],
    ["Audit background sync retries", "Blocked by 2 tasks"],
  ])
    assert.equal(await state(title).innerText(), text);
  // An agent already works on this one.
  assert.equal(await state("Fix native input focus").count(), 0);
  await shot("asana-dark");
  await narrow();
  assert(await state("Audit background sync retries").isVisible());
  assert(await fits(map));
  await shot("asana-mobile");
  await openTask("Audit background sync retries");
  const linked = await openLine("Linked tasks");
  await linked.locator(".relation").waitFor();
  await linked.getByText("Ducky could not check 1 task.").waitFor();
  assert(await fits(dialog));
  await shot("blocked-details-mobile");
  await newAgent.click();
  await dialog
    .locator(".blocked-by")
    .getByText("Ducky could not check 1 task.")
    .waitFor();
  // Once for the form, and once for the task under it.
  await page.keyboard.press("Escape");
  await newAgent.waitFor();
  await page.keyboard.press("Escape");
  await wide();
  // A task opened outside its project shows the comments too.
  await openTask("Resolve edits made offline");
  await (
    await openLine("Pull requests")
  )
    .getByText("1 unresolved comment", { exact: true })
    .waitFor();
  await shot("linked-comments-dark");
  await page.keyboard.press("Escape");
  await openTask("Sync notes between devices");
  await openMore();
  await newAgent.click();
  assert.match(await readPrompt(), /issues\/12 with gh/);
  // The task comes back, with the focus where it was.
  await button("Cancel").click();
  await dialog
    .getByRole("heading", { name: "Sync notes between devices" })
    .waitFor();
  assert(await newAgent.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Escape");
});
