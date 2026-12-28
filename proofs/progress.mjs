import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

const all = [
  ["Show the best notes first", "To read"],
  ["Choose which words to skip", "Needs an answer"],
  ["Keep the index up to date", "Not pushed"],
  ["Search while typing", "Working"],
  ["Highlight the words found", "PR #18 open"],
  ["Search in the archive", "Not checked"],
];

// What remains to do about each agent of a task, and the mark of the owner.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, board, card, tabs } = demo;
  const { openLine, shot, wide, narrow, fits } = demo;
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2319");
  const sessions = dialog.locator(".session");
  const group = dialog.locator(".finished-agents");
  const row = (title) => sessions.filter({ hasText: title });
  await openLine("Agents");
  await row("Search while typing").waitFor();
  const listed = async () => {
    const titles = await sessions
      .locator("b > span:first-child")
      .allInnerTexts();
    const labels = await sessions.locator(".status").allInnerTexts();
    return titles.map((title, i) => [title, labels[i]]);
  };
  assert.deepEqual(
    (await listed()).filter(([title]) => title),
    all,
  );
  await group.getByText("Finished 1").waitFor();
  assert.equal(await row("Ignore accents").isVisible(), false);
  await dialog.getByText("Ducky could not read its worktree.").waitFor();
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await shot("task-" + theme);
    await narrow();
    assert(await fits(dialog));
    const cut = await dialog
      .locator(".session .status")
      .evaluateAll(
        (list) => list.filter((el) => el.scrollWidth > el.clientWidth).length,
      );
    assert.equal(cut, 0);
    await shot("task-mobile-" + theme);
    await wide();
  }

  // Work that is not pushed asks first, and says what it is.
  await row("Keep the index up to date").locator(".row").click();
  await dialog.getByText("Not pushed", { exact: true }).waitFor();
  await shot("agent");
  await button("Mark as finished").click();
  await dialog
    .getByText("Not on GitHub: 2 uncommitted files on search-index.")
    .waitFor();
  await shot("confirm");
  await narrow();
  assert(await fits(dialog));
  await shot("confirm-mobile");
  await wide();
  await button("Cancel").click();
  await dialog.getByText("Not pushed", { exact: true }).waitFor();
  await button("Mark as finished").click();
  await button("Mark as finished").click();
  await button("Undo finished").waitFor();
  await dialog.getByText("Finished", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await group.getByText("Finished 2").click();
  await row("Keep the index up to date").getByText("Finished").waitFor();
  await shot("finished");
  await row("Keep the index up to date").locator(".row").click();
  await button("Undo finished").click();
  await dialog.getByText("Not pushed", { exact: true }).waitFor();
  // Nothing would be lost, so this one does not ask.
  await page.keyboard.press("Escape");
  await row("Show the best notes first").locator(".row").click();
  await button("Mark as finished").click();
  await button("Undo finished").waitFor();
  await page.keyboard.press("Escape");
  await row("Search while typing").locator(".row").click();
  await dialog.getByText("Working", { exact: true }).waitFor();
  assert.equal(await button("Mark as finished").count(), 0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // The label is the same on every page.
  await tabs.getByText("Team").click();
  const agent = (title) => map.locator(".session").filter({ hasText: title });
  for (const [title, label] of all.slice(1))
    await agent(title).getByText(label, { exact: true }).waitFor();
  const finished = map.locator(".finished-agents");
  assert.equal(await agent("Show the best notes first").isVisible(), false);
  await finished.getByText("Finished 2").click();
  await agent("Show the best notes first").getByText("Finished").waitFor();
  await shot("project-agents");
  await narrow();
  assert(await fits(map));
  await finished.scrollIntoViewIfNeeded();
  await shot("project-agents-mobile");
  await wide();
  await map.getByRole("button", { name: /^Board/ }).click();
  const needs = board
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needs.getByText("Keep the index up to date").waitFor();
  await card("Choose which words to skip")
    .getByText("Needs an answer", { exact: true })
    .waitFor();
  assert.equal(
    await needs
      .getByText(/Show the best notes|Highlight the words found|Ignore accents/)
      .count(),
    0,
  );
  await needs.getByText("Ready to merge").first().waitFor();
  await shot("attention");
  await narrow();
  assert(await fits(map));
  await shot("attention-mobile");
});
