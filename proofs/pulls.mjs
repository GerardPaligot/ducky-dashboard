import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { viewsOf } from "./lib/views.mjs";

// The pull requests of every project, with their agents.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const views = viewsOf(demo);
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "notes #15" }).waitFor();
  await map.locator(".pull").filter({ hasText: "android #8431" }).waitFor();
  // Each project is asked by itself, and says when it was read.
  await page
    .getByRole("status")
    .filter({ hasText: /read just now/ })
    .waitFor();
  const noCI = map.locator(".pull").filter({ hasText: "notes #16" });
  assert.equal(await noCI.locator(".checks").count(), 0);
  const review = (row) =>
    row.locator(".review").evaluate((el) => el.getBoundingClientRect().left);
  assert.equal(
    await review(noCI),
    await review(map.locator(".pull").filter({ hasText: "android #8431" })),
  );
  const busy = map.locator(".pull").filter({ hasText: "android #8429" });
  const count = busy.getByText("3 agents · 2 running", { exact: true });
  await count.waitFor();
  await noCI.getByText("No agents", { exact: true }).waitFor();
  await shot("pulls-dark");
  // The panel narrows the list, so the width of the window does not decide.
  await page.locator(".rail").waitFor();
  for (const width of [1220, 1300, 1121, 1001]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.deepEqual(
      await map
        .locator(".pull b")
        .evaluateAll((titles) =>
          titles
            .filter((el) => el.scrollWidth > el.clientWidth)
            .map((el) => el.textContent),
        ),
      [],
    );
    if (width === 1220) await shot("pulls-panel");
  }
  await narrow();
  assert(await fits(map));
  assert(await count.isVisible());
  assert(await fits(count));
  await shot("pulls-mobile");
  await busy.click();
  await dialog.getByText("Linked work").waitFor();
  assert(await fits(dialog));
  await shot("pull-agents-mobile");
  await wide();
  const listed = dialog.locator(".row").filter({ hasText: "Agent" });
  assert.deepEqual(
    [
      await listed.locator("b").allInnerTexts(),
      await listed.locator(".status").allInnerTexts(),
    ],
    [
      [
        "Profile cold starts",
        "Trace the first frame",
        "Record a startup baseline",
      ],
      ["Working", "Working", "PR #8429 open"],
    ],
  );
  await shot("pull-agents-dark");
  await page.keyboard.press("Escape");
  await map.locator(".pull").filter({ hasText: "notes #15" }).click();
  await dialog.getByText("notes #15", { exact: true }).waitFor();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // A bot named this branch as its project asks. Its agent works on the one of this Mac.
  await map.locator(".pull").filter({ hasText: "android #8431" }).click();
  const names = dialog.getByText("fix/alex/input-focus → develop");
  await names.waitFor();
  assert.match(await names.innerText(), /\nOn this Mac: ducky\/[\w-]{36}$/);
  await views("names-pull");
  await dialog.locator(".row").filter({ hasText: "Agent" }).first().click();
  const both = dialog.getByText("On GitHub: fix/alex/input-focus");
  await both.waitFor();
  assert.match(await both.innerText(), /^ducky\/[\w-]{36}$/m);
  await views("names-agent");
  await page.keyboard.press("Escape");

  // So does its worktree.
  await button("Worktrees").click();
  // Its projects are asked one by one too.
  await page
    .getByRole("status")
    .filter({ hasText: /read just now/ })
    .waitFor();
  await map.getByRole("heading", { name: /^In use/ }).click();
  const tree = map
    .locator(".worktree")
    .filter({ hasText: "worktrees/android-input-focus" });
  await tree.getByText("Details", { exact: true }).click();
  const there = tree.locator("dl > div").filter({ hasText: "On GitHub" });
  await there.getByText("fix/alex/input-focus", { exact: true }).waitFor();
  await tree.scrollIntoViewIfNeeded();
  await shot("names-worktree");
});
