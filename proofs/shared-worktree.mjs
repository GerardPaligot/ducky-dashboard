import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A pull request whose worktree is free, and one whose worktree is taken.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, preview, adjust, addBot } = demo;
  await page.goto(base + "/?demo#projects/browser");
  const worktree = dialog.getByRole("combobox", {
    name: "Worktree",
    exact: true,
  });
  const launchOn = async (number) => {
    await tabs.getByText("Pull requests").click();
    await map.locator(".pull").filter({ hasText: number }).click();
    await dialog.getByRole("button", { name: "New agent" }).click();
    if (await button("Create a bot").count()) await addBot();
    await dialog.getByText(/Prompt preview/).click();
  };
  const sharing = /This worktree is shared with other agents/;
  await launchOn("#8431");
  await dialog.getByText("An agent is working there.").waitFor();
  assert.equal(await worktree.inputValue(), "new");
  assert(await worktree.locator("option[value=shared]").isDisabled());
  assert.doesNotMatch(await preview.innerText(), sharing);
  await shot("worktree-taken-dark");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await launchOn("#8426");
  await dialog.getByText("Until this agent finishes").waitFor();
  assert.equal(await worktree.inputValue(), "shared");
  assert.match(await preview.innerText(), sharing);
  await shot("worktree-shared-dark");
  await adjust();
  await dialog.getByLabel("Orchestrator").selectOption("orca");
  await dialog.getByText("Orca does not know this worktree.").waitFor();
  assert.equal(await worktree.inputValue(), "new");
  await shot("worktree-unknown-dark");
  await dialog.getByLabel("Orchestrator").selectOption("paseo");
  await dialog.getByText("Until this agent finishes").waitFor();
  await worktree.selectOption("new");
  assert.doesNotMatch(await preview.innerText(), sharing);
  assert.equal(await dialog.getByText("Until this agent").count(), 0);
  await worktree.selectOption("shared");
  await narrow();
  assert(await fits(dialog));
  await worktree.scrollIntoViewIfNeeded();
  await shot("worktree-shared-mobile");
  await wide();
  await button("Launch agent").click();
  await dialog.waitFor({ state: "hidden" });
  await tabs.getByText("Agents").click();
  await map.locator(".agent").filter({ hasText: "Address feedback" }).click();
  await dialog.getByText("Shares its worktree with").waitFor();
  await dialog
    .locator(".line")
    .filter({ hasText: "Review tab restoration" })
    .getByText("Paseo")
    .waitFor();
  await shot("worktree-neighbours-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("worktree-neighbours-mobile");
  await wide();
  await page.keyboard.press("Escape");
  await launchOn("#8426");
  await dialog.getByText("An agent is working there.").waitFor();
  await button("Cancel").click();
  await page.keyboard.press("Escape");
});
