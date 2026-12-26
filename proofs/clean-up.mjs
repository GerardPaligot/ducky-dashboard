import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";

// A completed task offers its own worktrees, without the one that holds work.
await proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, shot, wide, narrow, fits } = demo;
  const task = "Keep the cursor after a sync";
  await button("Projects").click();
  await map
    .getByRole("button", { name: /^notes/ })
    .first()
    .click();
  await map.getByRole("button", { name: /^Tasks/ }).click();
  await map.getByRole("button", { name: /^Completed \d/ }).click();
  await map.getByText(task, { exact: true }).click();
  await button("Remove its worktrees").waitFor();
  await shot("task-dark");
  await button("Remove its worktrees").click();
  assert.equal(await dialog.locator(".row").count(), 1);
  await dialog.getByText("fix/cursor-after-sync").waitFor();
  await dialog.getByText("Notes · Task complete").waitFor();
  // Back to the task, then to the page.
  await page.keyboard.press("Escape");
  await button("Remove its worktrees").waitFor();
  await page.keyboard.press("Escape");

  // The line of Attention opens the same list as the page of the worktrees.
  await button("Worktrees").click();
  await button("Clean up 4").click();
  const names = () => dialog.locator(".row b").allInnerTexts();
  const listed = await names();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: /^Attention/ }).click();
  await map.getByText("4 worktrees to remove · 6.8 GB").waitFor();
  await shot("attention-dark");
  await narrow();
  assert(await fits(map));
  await shot("attention-mobile");
  await wide();
  await button("Clean up").click();
  assert.deepEqual(await names(), listed);
  for (const text of [
    "Android · Pull request merged",
    "Android · Pull request closed",
    "Notes · No activity for seven days",
    /files that Git ignores.*Paseo and Orca close the agents.*branches stay/,
    "3.4 GB",
    // Measured after the list opened.
    "96 MB",
  ])
    await dialog.getByText(text).waitFor();
  await dialog.getByLabel("search-in-notes").uncheck();
  await shot("clean-up-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("clean-up-mobile");
  await wide();
  await button("Remove 3 worktrees").click();
  await page.getByText("Demo · 2 of 3 worktrees removed").waitFor();
  await map.getByText("About 3.8 GB freed.").waitFor();
  await map.getByText("It has a new file that is not committed.").waitFor();
  await button("Clean up 1").waitFor();
  await shot("clean-up-result-dark");
  await nav.getByRole("button", { name: /^Attention/ }).click();
  await map.getByText("1 worktree to remove · 96 MB").waitFor();
  await button("Worktrees").click();
  await button("Light mode").click();
  await button("Clean up 1").click();
  await dialog.getByText("96 MB").waitFor();
  await shot("clean-up-light");
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: /^Attention/ }).click();
  await shot("attention-light");
});

// A paired phone can do the same as the Mac.
await prove(async ({ page, base, map, dialog, button, narrow, fits, shot }) => {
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
  assert(await dialog.getByLabel("fix/cursor-after-sync").isChecked());
  assert(await fits(dialog));
  await shot("task-list-mobile");
  await button("Remove 1 worktree").click();
  await page.getByText("Demo · 1 of 1 worktree removed").waitFor();
  await map.getByText("About 412 MB freed.").waitFor();
  assert(await fits(map));
});
