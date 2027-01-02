import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { readPrompt } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerPrompts } from "./lib/prompts.mjs";
import { answerProject } from "./lib/server.mjs";

const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await answerPrompts(page);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === base && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
  await page.goto(base + "/?demo");
  const dialog = page.getByRole("dialog");
  const count = (name) =>
    dialog.getByRole("button", { name, exact: true }).count();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await dialog
    .getByRole("textbox", { name: "Search" })
    .fill("Fix native input focus… · Reviewer");
  await dialog
    .locator(".row")
    .filter({ has: page.locator("code").getByText("Agent", { exact: true }) })
    .click();
  await dialog.getByText("To read", { exact: true }).waitFor();
  assert.equal(await count("New agent"), 1);
  assert.equal(await count("Reuse agent"), 1);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Pull requests", exact: true })
    .click();
  await page.locator(".pull").filter({ hasText: "#8431" }).click();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  assert.equal(await count("New agent"), 1);
  assert.equal(await count("Reuse agent"), 1);
  await dialog.getByRole("button", { name: "New agent", exact: true }).click();
  const prompt = await readPrompt(dialog);
  assert.match(prompt, /Evaluate PR feedback/);
  assert.match(prompt, /push to the PR branch/);
  assert.doesNotMatch(prompt, /Implement the task/);
  console.log(
    "outside a project, New/Reuse agent and the review-fixer prompt are offered",
  );
} catch (error) {
  await showFailure(browser, "attention");
  throw error;
} finally {
  await browser.close();
  await close();
}

// The board of a project, then what the lists outside a project say.
await proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, shot, wide, narrow, fits } = demo;
  const {
    board,
    card,
    working,
    inspectCard,
    feedback,
    taskChoice,
    mate,
    pickBot,
    runOutside,
    attention,
    openMore,
    newAgent,
  } = demo;
  // A run outside any project stays out of the board of this one.
  await runOutside();
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await button("Light mode").click();
  await button("Show all").click();
  await board.getByText("Fix native input focus… · Reviewer").waitFor();
  // A PR that is ready to merge needs the owner, and so does one with conflicts, and its task is listed with them.
  // The default branch that was not tested is there too, and an older security problem.
  assert.deepEqual(await board.locator("h2 code").allTextContents(), [
    "7",
    "2",
    "1",
    "0",
    "5",
  ]);
  assert.doesNotMatch(
    await board.innerText(),
    /Smooth tab gestures|#8430|Write the code/,
  );
  const panel = page
    .locator("header")
    .getByRole("button", { name: /^Needs you/ });
  // The lanes have one row beside the services when the panel is closed.
  await panel.click();
  const lanes = await board
    .locator("h2")
    .evaluateAll((headers) => headers.map((h) => h.offsetTop));
  assert.equal(new Set(lanes).size, 1);
  await panel.click();
  await shot("project-attention-light");
  await button("Dark mode").click();
  await shot("project-attention-dark");
  await inspectCard("Fix native input focus… · Reviewer");
  await newAgent.click();
  assert.equal(await taskChoice.inputValue(), "1000");
  // Several bots can do it, so none is chosen for the owner.
  await mate("Implementer").waitFor();
  await mate("Second opinion").waitFor();
  assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
  assert(await button("Start agent").isDisabled());
  await dialog.getByText("Choose a teammate.").waitFor();
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await inspectCard("Restore focus on reopen");
  await page.keyboard.press("Escape");
  await feedback("Test tab restore on API 35", "8426");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await map.getByRole("searchbox").fill("#8431");
  await working.getByText("Restore focus on reopen").waitFor();
  assert.equal(await board.getByRole("button").count(), 3);
  await board.getByRole("button", { name: "Open in Orca" }).waitFor();
  await board.getByText("CI failed").click();
  await dialog.getByText("UI tests").waitFor();
  await page.keyboard.press("Escape");
  await map.getByRole("searchbox").clear();
  await board.getByText("Fix native input focus… · Reviewer").click();
  await dialog.getByText("Task", { exact: true }).click();
  await openMore();
  await newAgent.waitFor();
  assert.match(page.url(), /#projects\/browser\/board\/tasks\/1000$/);
  await page.keyboard.press("Escape");
  await board.getByText("Fix native input focus… · Reviewer").waitFor();
  assert.match(page.url(), /#projects\/browser\/board$/);
  await narrow();
  assert(await fits(map));
  await shot("project-attention-mobile");
  await wide();
  await inspectCard("Fix native input focus… · Reviewer");
  await dialog.getByText("Reuse agent").click();
  const agents = dialog.getByRole("group", { name: "Which agent continues?" });
  assert(
    await agents
      .getByRole("radio", { name: /Fix native input focus… · Reviewer/ })
      .isChecked(),
  );
  assert.equal(await taskChoice.inputValue(), "1000");
  await pickBot("Implementer");
  await button("Send to Reviewer").click();
  await button("Send to Reviewer").waitFor({ state: "detached" });
  await dialog
    .getByRole("heading", {
      name: "Fix native input focus after restoring a tab",
    })
    .waitFor();
  await page.keyboard.press("Escape");
  await working.getByText("Fix native input focus… · Reviewer").waitFor();
  assert.equal(await card("Fix native input focus… · Reviewer").count(), 1);

  // Approval is enough without CI, on the board, in the total and in the list.
  await page.reload();
  await attention("notes");
  const lane = board
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name: /^Approved/ }) });
  const ready = lane.getByRole("button").filter({ hasText: "#16" });
  await ready.getByText("Approved", { exact: true }).waitFor();
  assert.equal(await ready.locator(".checks").count(), 0);
  await shot("approved-dark");
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  // The total also has the ones that are ready to merge.
  const summary = map
    .locator(".summaries")
    .getByRole("button", { name: /^Approved/ });
  const total = Number(await summary.locator("strong").innerText());
  await summary.click();
  await map.locator(".pull").filter({ hasText: "notes #16" }).waitFor();
  assert.equal(await map.locator(".pull").count(), total);

  // One without a project stays in the list, and its panel says that it is quiet.
  await button("Pull requests").click();
  await map
    .locator(".pull")
    .filter({ hasText: "Try a shorter address bar" })
    .click();
  await dialog.getByText("No activity for 12 days").waitFor();
  await dialog.getByRole("button", { name: /^Hide/ }).click();
  await page.getByText(/^Demo · .*is hidden until/).waitFor();
  await dialog
    .getByRole("heading", { name: "Try a shorter address bar" })
    .waitFor();
  assert.equal(await dialog.getByText(/No activity for/).count(), 0);
});

// Starting work on a task clears its earlier agent.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { attention, board, card, working, openTask, pickBot } = demo;
  const { openLine, openMore, newAgent } = demo;
  const old = "Fix native input focus… · Reviewer";
  const total = map.getByRole("button", { name: /^Board/ });
  const needsYou = board
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  // The button of the board and its lane must say the same.
  async function count() {
    await attention("Browser");
    const lane = Number(await needsYou.locator("h2 code").innerText());
    assert.equal(Number((await total.innerText()).match(/\d+/)[0]), lane);
    return { lane, listed: await needsYou.getByText(old).count() };
  }
  const before = await count();
  assert.equal(before.listed, 1);
  await card(old).getByRole("button").first().click();
  await newAgent.click();
  await pickBot("Implementer");
  await button("Start Implementer").click();
  // Its task is on screen again, after the form.
  await button("Start Implementer").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const after = await count();
  assert.deepEqual(after, { lane: before.lane - 1, listed: 0 });
  await working.getByText("Fix native input focus… · Implementer").waitFor();
  await shot("cleared-board");

  // Its panel says why, and can put it back.
  await openTask("Fix native input focus");
  const agents = await openLine("Agents");
  await agents.locator(".row").filter({ hasText: old }).click();
  const why = "Cleared: you started a bot on this task after it";
  await dialog.getByText(why).waitFor();
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await shot("cleared-panel-" + theme);
  }
  await narrow();
  assert(await fits(dialog));
  await shot("cleared-panel-mobile");
  await wide();
  await button("Show again").click();
  await page.getByText(/^Demo · This agent is in “Needs you” again/).waitFor();
  assert.equal(await dialog.getByText(why).count(), 0);
  await page.keyboard.press("Escape");
  assert.deepEqual(await count(), before);

  // A run from outside the project clears it too.
  await openTask("Fix native input focus");
  await openMore();
  await newAgent.click();
  await pickBot("Implementer");
  await button("Start Implementer").click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await count(), after);
});

// The worktrees that nobody needs have a line on the home page, once Ducky knows them.
await prove(async (tools) => {
  const { page, base, map, board, button, narrow, fits } = tools;
  const { attention } = tools;
  await answerProject(page);
  const safe = (count) =>
    Array.from({ length: count }, (_, i) => ({
      id: "/work/safe-" + i,
      title: "Task safe-" + i,
      project: "Android",
      sourceIds: ["p1"],
      main: false,
      branch: "topic/safe-" + i,
      head: "a".repeat(40),
      group: "safe",
      reason: "task-complete",
      removable: true,
      kept: false,
      agents: [],
    }));
  const open = {
    ...{ ...safe(1)[0], id: "/work/open", branch: "topic/open" },
    ...{ group: "active", reason: undefined, removable: false },
  };
  const kept = { ...safe(1)[0], id: "/work/kept", kept: true };
  const recent = {
    ...{ ...safe(1)[0], id: "/work/recent", group: "recent" },
    ...{ reason: undefined, activeAt: "2026-01-31T10:00:00Z" },
  };
  const check = (worktrees, sizes, measuring = false) => ({
    ...(worktrees && { list: { worktrees, errors: [] } }),
    checking: !worktrees,
    sizes: { sizes: Object.fromEntries(sizes), measuring },
  });
  const sizesOf = (worktrees, bytes) => worktrees.map((w) => [w.id, bytes]);
  // Ducky does not answer without one.
  let known;
  let asked = 0;
  const held = Promise.withResolvers();
  await page.route("**/api/page/worktree-check", async (route) => {
    asked++;
    await held.promise;
    return known ? route.fulfill({ json: known }) : route.abort();
  });
  const next = (event) =>
    page.waitForEvent(event, {
      predicate: (r) => r.url().endsWith("/api/page/worktree-check"),
    });
  // Nothing asks by the clock. The page asks again when the owner comes back to it.
  const comeBack = () =>
    page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.goto(base);
  const line = map.getByText(/worktrees? to remove/);

  // The page does not wait for the answer.
  await map.getByText("Test session").waitFor();
  assert.equal(await line.count(), 0);
  // A check that fails says nothing.
  const failed = next("requestfailed");
  held.resolve();
  await failed;
  assert.equal(await line.count(), 0);
  assert.equal(await map.getByRole("alert").count(), 0);
  // Neither does the first check while it runs, nor one that finds nothing safe.
  for (const [answer, wait] of [
    [check(undefined, []), 0],
    [check([open, kept, recent], []), 3000],
  ]) {
    known = answer;
    const read = next("requestfinished");
    await (wait ? page.clock.runFor(wait) : comeBack());
    await read;
    assert.equal(await line.count(), 0);
  }

  const all = safe(12);
  known = check([...all, open, kept, recent], [], true);
  await comeBack();
  await map.getByText("12 worktrees to remove", { exact: true }).waitFor();
  // The sizes follow soon.
  known = check([...all, open, kept, recent], sizesOf(all.slice(1), 7e8), true);
  await page.clock.runFor(3000);
  await map.getByText("12 worktrees to remove · at least 7.7 GB").waitFor();
  known = check(
    [...all, open, kept, recent],
    [[all[0].id, null], ...sizesOf(all.slice(1), 1e9)],
  );
  await page.clock.runFor(3000);
  await map.getByText("12 worktrees to remove · at least 11 GB").waitFor();
  known = check([...all, open, kept, recent], sizesOf(all, (2 / 3) * 1e9));
  await comeBack();
  await map
    .getByText("12 worktrees to remove · 8 GB", { exact: true })
    .waitFor();
  await narrow();
  assert(await fits(map));
  // The page shows the same list at once, while Ducky checks again.
  await button("Clean up").click();
  await map.getByText("Select all 12").waitFor();
  assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);
  const again = next("requestfinished");
  await button("Overview").click();
  await again;

  // The last result stays when Ducky does not answer.
  known = undefined;
  const lost = next("requestfailed");
  await comeBack();
  await lost;
  await line.waitFor();
  known = check(safe(1), []);
  await comeBack();
  await map.getByText("1 worktree to remove", { exact: true }).waitFor();
  // The board of a project has no such line, and asks for no check.
  await attention("Example project");
  await board.waitFor();
  assert.equal(await line.count(), 0);
  const before = asked;
  await page.clock.runFor(61000);
  assert.equal(asked, before);
});
