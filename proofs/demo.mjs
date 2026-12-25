import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { serveApp, showFailure } from "./app.mjs";
// The live check reads the running copy. The demo needs only the built page.
const app = process.env.DUCKY_LIVE_READ === "1" ? undefined : await serveApp();
const base = app?.base ?? process.env.DUCKY_URL ?? "http://127.0.0.1:4179";
const root = fileURLToPath(new URL("output", import.meta.url));
await mkdir(root, { recursive: true });
const folder = await mkdtemp(root + "/ui-");
console.log(folder);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 1000 },
  });
  const failures = [];

  page.on("pageerror", (e) => failures.push(e.message));
  page.setDefaultTimeout(5000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const shots = (name) =>
    page.screenshot({ path: folder + "/" + name + ".png" });
  const requests = [];
  await page.route("**/api/**", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto(base + "/?demo");
  await page.getByText("Needs attention").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const unread = page
    .locator(".attention")
    .filter({ hasText: "Finished · Unread" });
  await unread
    .getByText("Fix native input focus after restoring a tab")
    .waitFor();
  await shots("dark");
  await button("Light mode").click();
  await page.reload();
  await button("Dark mode").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shots("light");
  await button("Dark mode").click();
  const map = page.getByRole("main");
  const nav = page.getByRole("navigation");
  assert.deepEqual(
    await nav
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-label")),
      ),
    [
      "Overview",
      "Attention",
      "Projects",
      "My tasks",
      "Pull requests",
      "Reviews",
      "Worktrees",
      "Crashes",
      "ANRs",
      "Settings",
    ],
  );
  await page.keyboard.press("Control+k");
  const jump = page.getByRole("dialog");
  await jump.getByText("Attention", { exact: true }).waitFor();
  for (const name of ["Connections", "Agents"]) {
    assert.equal(await jump.getByText(name, { exact: true }).count(), 0);
  }
  await page.keyboard.press("Escape");
  for (const hash of ["connections", "agents"]) {
    await button("Projects").click();
    await page.goto(base + "/?demo#" + hash);
    await map.getByRole("heading", { name: "Overview" }).waitFor();
    await page.reload();
    await map.getByRole("heading", { name: "Overview" }).waitFor();
    assert.equal(await button("Overview").getAttribute("aria-current"), "page");
  }
  await map.getByText("Running", { exact: true }).first().click();
  await map.getByText("Working").waitFor();
  await button("Overview").click();
  await button("New run").click();
  const dialog = page.getByRole("dialog");
  const provider = dialog.getByRole("combobox", {
    name: "Provider",
    exact: true,
  });
  const profile = dialog.getByRole("combobox", {
    name: "Profile",
    exact: true,
  });
  const model = dialog.getByRole("combobox", { name: "Model", exact: true });
  const reasoning = dialog.getByRole("combobox", {
    name: "Reasoning",
    exact: true,
  });
  const pull = dialog.getByLabel("Pull request");
  const taskChoice = dialog.getByRole("combobox", {
    name: "Task",
    exact: true,
  });
  await profile.selectOption("architect");
  await model.selectOption("demo-codex");
  await reasoning.selectOption("high");
  await model.selectOption("demo-fast");
  assert(await reasoning.isDisabled());
  assert.equal(await reasoning.inputValue(), "");
  await provider.selectOption("claude");
  assert.equal(await model.inputValue(), "");
  await model.selectOption("demo-claude");
  await reasoning.selectOption("medium");
  await button("Save defaults").click();
  await shots("global-launch");
  await page.reload();
  await button("New run").click();
  assert.equal(await profile.inputValue(), "auto");
  assert.equal(await provider.inputValue(), "codex");
  await profile.selectOption("architect");
  assert.equal(await provider.inputValue(), "claude");
  assert.equal(await model.inputValue(), "demo-claude");
  assert.equal(await reasoning.inputValue(), "medium");
  await button("Reset defaults").click();
  assert.equal(await provider.inputValue(), "codex");
  assert.equal(await model.inputValue(), "");
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await page.getByText("Review new settings", { exact: true }).first().click();
  await page.getByRole("dialog").waitFor();
  await shots("inspect");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox").fill("Review new settings");
  await page
    .getByRole("dialog")
    .getByText("Review new settings", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  await button("Attention").click();
  await page.getByText("Working").waitFor();
  await page.locator(".board").getByText("Finished · Unread").waitFor();
  await shots("board");
  await page.getByRole("main").getByText("CI failed").click();
  await dialog.getByText("Linked work").waitFor();
  await dialog.getByText("UI tests").waitFor();
  await shots("checks");
  await page.keyboard.press("Escape");
  for (const name of ["My tasks", "Reviews", "ANRs", "Crashes"]) {
    await button(name).click();
    await page.getByRole("heading", { name, exact: true }).waitFor();
  }
  await page.getByRole("main").getByText("WebView.onTouchEvent").click();
  await button("Investigate with dstack").click();
  assert.match(
    await dialog.getByRole("textbox").inputValue(),
    /android-vitals/,
  );
  await page.keyboard.press("Escape");
  await button("Settings").click();
  const android = map.getByRole("checkbox", { name: /Android/ });
  assert(await android.isChecked());
  await page.getByText("Demo · Run started").waitFor({ state: "hidden" });
  await shots("settings");
  await android.uncheck();
  await button("Save selection").click();
  await button("Overview").click();
  await map.getByText("No agents to display.").waitFor();
  assert.equal(await button("New run").count(), 0);
  assert.equal(await page.getByText("Review tab restoration").count(), 0);
  await button("Settings").click();
  await android.check();
  await button("Save selection").click();
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Review tab restoration").waitFor();
  assert.equal(await button("New run").count(), 0);
  await button("New agent").waitFor();
  const newProject = async (tracker) => {
    await button("New project").click();
    // The demo's owner is not DuckDuckGo, so its tasks start as GitHub Issues.
    assert(await dialog.getByLabel("GitHub Issues").isChecked());
    await dialog.getByLabel(tracker, { exact: true }).check();
  };
  const rows = map.locator(".project-task");
  await rows
    .filter({ hasText: "Fix native input" })
    .getByText("Working", { exact: true })
    .waitFor();
  assert.equal(await rows.getByText("Review tab restoration").count(), 0);
  await rows
    .filter({ hasText: "Add a shortcut for new tabs" })
    .getByText("No linked agent")
    .waitFor();
  await page.getByText("Selection saved").waitFor({ state: "hidden" });
  await shots("project-dark");
  await button("Light mode").click();
  await shots("project-light");
  const tabs = map.locator(".project-tabs");
  const board = map.locator(".board");
  await map.getByText("View all").click();
  await board.getByText("Review tab restoration").waitFor();
  // A PR with conflicts needs the owner, and its task is listed with them.
  assert.deepEqual(await board.locator("h2 code").allTextContents(), [
    "3",
    "2",
    "1",
    "1",
    "3",
  ]);
  assert.doesNotMatch(
    await board.innerText(),
    /Smooth tab gestures|#8430|Review new settings/,
  );
  const lanes = await board
    .locator("h2")
    .evaluateAll((headers) => headers.map((h) => h.offsetTop));
  assert.equal(new Set(lanes).size, 1);
  await shots("project-attention-light");
  await button("Dark mode").click();
  await shots("project-attention-dark");
  const card = (text) =>
    board.locator(":scope > div > div").filter({ hasText: text });
  const preview = dialog.locator("pre");
  const working = board
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name: /^Working/ }) });
  async function inspectCard(title) {
    const target = card(title)
      .getByRole("button")
      .filter({ hasNotText: "Open in Orca" });
    assert.equal(await target.count(), 1);
    await target.click();
    await dialog.getByRole("button", { name: "New agent" }).waitFor();
    await dialog.getByRole("button", { name: "Reuse agent" }).waitFor();
    assert.equal(await button("Launch agent").count(), 0);
  }
  async function feedback(title, number, reuse = false) {
    await inspectCard(title);
    await dialog.getByText("Address feedback", { exact: true }).waitFor();
    await dialog
      .getByRole("button", { name: reuse ? "Reuse agent" : "New agent" })
      .click();
    assert.equal(await taskChoice.count(), 0);
    if (!reuse) {
      await dialog.getByText(/Prompt preview/).click();
      const text = await preview.innerText();
      assert(text.includes("/pull/" + number + " at " + "a".repeat(40)));
      assert.match(
        text,
        /comments[\s\S]*tests[\s\S]*verification succeeds[\s\S]*push/i,
      );
      assert(!text.includes("undefined"));
    }
  }
  await inspectCard("Review tab restoration");
  await dialog.getByText("New agent").click();
  assert.equal(await taskChoice.inputValue(), "1000");
  assert.equal(await profile.inputValue(), "auto");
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
  await board.getByText("Review tab restoration").click();
  await dialog.getByText("Task", { exact: true }).click();
  await dialog.getByText("New agent").waitFor();
  assert.match(page.url(), /#projects\/browser\/tasks\/1000$/);
  await page.keyboard.press("Escape");
  await board.getByText("Review tab restoration").waitFor();
  assert.match(page.url(), /#projects\/browser$/);
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("project-attention-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  // A blocked task keeps the same buttons and says what it waits for.
  await card("Let people edit shortcuts")
    .getByText("Blocked by 1 task")
    .waitFor();
  await card("Add a shortcut for new tabs").getByText("Ready").waitFor();
  await inspectCard("Let people edit shortcuts");
  await dialog.getByText("Blocked by 1 task").waitFor();
  await shots("blocked-panel-dark");
  await dialog.getByText("New agent").click();
  await dialog
    .locator(".blocked-by")
    .getByText("Add a shortcut for new tabs")
    .waitFor();
  await button("Launch agent").click({ trial: true });
  await dialog.getByText(/Prompt preview/).click();
  assert.doesNotMatch(await preview.innerText(), /block/i);
  await shots("blocked-launch-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("blocked-launch-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Cancel").click();
  await dialog
    .locator(".relation")
    .filter({ hasText: "Add a shortcut for new tabs" })
    .click();
  assert.match(page.url(), /tasks\/2000$/);
  await dialog.getByText("Waiting for this task").waitFor();
  await page.keyboard.press("Escape");
  await inspectCard("Add a shortcut for new tabs");
  await dialog.getByText("New agent").click();
  assert.equal(await taskChoice.inputValue(), "2000");
  assert.equal(await profile.inputValue(), "auto");
  await button("Launch agent").click();
  await dialog.getByText("dstack:auto", { exact: true }).first().waitFor();
  assert.match(page.url(), /tasks\/2000$/);
  await page.keyboard.press("Escape");
  await working.getByText("dstack:auto", { exact: true }).waitFor();
  assert.equal(await board.getByText("Ready", { exact: true }).count(), 0);
  await board.getByText("Blocked by 1 task").waitFor();
  await inspectCard("Review tab restoration");
  await dialog.getByText("Reuse agent").click();
  assert.equal(
    await dialog.getByLabel("Existing agent").inputValue(),
    "demo-review",
  );
  assert.equal(await taskChoice.inputValue(), "1000");
  await button("Send to agent").click();
  await dialog
    .getByRole("heading", {
      name: "Fix native input focus after restoring a tab",
    })
    .waitFor();
  await page.keyboard.press("Escape");
  await working.getByText("Review tab restoration").waitFor();
  assert.equal(await card("Review tab restoration").count(), 1);
  await button("Light mode").click();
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
  await shots("agents-light");
  await button("Dark mode").click();
  await shots("agents-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Light mode").click();
  await tabs.getByText("Overview").click();
  await map
    .locator(".project-task")
    .getByText("Fix native input focus after restoring a tab")
    .last()
    .click();
  await dialog.getByText("#8431", { exact: true }).waitFor();
  assert.match(page.url(), /#projects\/browser\/tasks\/1000$/);
  await dialog
    .getByText("Review tab restoration", { exact: true })
    .first()
    .waitFor();
  await shots("task-light");
  await dialog.getByText("New agent").click();
  await dialog.getByText(/Prompt preview/).click();
  assert.match(await preview.innerText(), /\$dstack:auto/);
  await profile.selectOption("challenger");
  await provider.selectOption("claude");
  assert.match(await preview.innerText(), /\/dstack:interrogate/);
  await profile.selectOption("reviewer");
  assert(await button("Launch agent").isDisabled());
  await dialog.getByLabel("Pull request").selectOption("8431");
  await dialog.getByLabel("Instructions").fill("Check keyboard focus");
  assert.match(
    await preview.innerText(),
    /pull\/8431[\s\S]*Check keyboard focus/,
  );
  // Posting is a choice of each form, for this profile only.
  const posting = dialog.getByLabel("Post comments on the PR");
  assert(!(await posting.isChecked()));
  assert.doesNotMatch(await preview.innerText(), /You may publish/);
  await posting.check();
  await dialog
    .getByText("sample-owner will post the comments on GitHub.")
    .waitFor();
  await dialog.getByText(/^.*Everyone can read them/).waitFor();
  assert.match(
    await preview.innerText(),
    /prints sample-owner,[\s\S]*example\/android\/pulls\/8431\/reviews/,
  );
  await posting.scrollIntoViewIfNeeded();
  await shots("launch-comments-light");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await posting.scrollIntoViewIfNeeded();
  await shots("launch-comments-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await profile.selectOption("challenger");
  assert.equal(await posting.count(), 0);
  await profile.selectOption("reviewer");
  assert(!(await posting.isChecked()));
  await posting.check();
  await button("Cancel").click();
  await dialog.getByText("New agent").click();
  await dialog.getByText(/Prompt preview/).click();
  await profile.selectOption("reviewer");
  assert(!(await posting.isChecked()));
  await dialog.getByLabel("Pull request").selectOption("8431");
  assert.doesNotMatch(await preview.innerText(), /You may publish/);
  await shots("launch-light");
  await button("Launch agent").click();
  await dialog.getByText("PR reviewer", { exact: true }).first().waitFor();
  await dialog.getByText("New agent").click();
  await profile.selectOption("custom");
  assert(await button("Launch agent").isDisabled());
  await dialog.getByLabel("Instructions").fill("Summarize test coverage");
  await button("Launch agent").click();
  await dialog.getByText("Custom", { exact: true }).first().waitFor();
  await dialog.getByText("PR reviewer", { exact: true }).first().waitFor();
  // Returns once the form shows the review of this PR and what it costs.
  async function interrogate(number) {
    await button("Interrogate").first().click();
    assert.equal(await profile.inputValue(), "challenger");
    assert.equal(
      await profile.locator("option:checked").innerText(),
      "dstack:interrogate",
    );
    await dialog.getByText(/at least two more reviewers/).waitFor();
    await dialog.getByText(/Prompt preview/).click();
    const text = await preview.innerText();
    assert(text.includes("/pull/" + number + " at " + "a".repeat(40)));
    assert.match(text, /dstack:interrogate Review[\s\S]*origin\/develop/);
    assert(await button("Launch agent").isEnabled());
  }
  const names = await dialog
    .locator(".task-pr")
    .first()
    .getByRole("button")
    .allInnerTexts();
  assert.deepEqual(names.slice(1, 3), ["Review PR", "Interrogate"]);
  // Nobody requested changes, but two comments are open.
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await button("Address feedback").click();
  await dialog.getByText(/resolve robot comments with your GitHub/).waitFor();
  assert.equal(await profile.inputValue(), "review-fixer");
  assert.equal(await posting.count(), 0);
  await shots("task-feedback-light");
  await button("Cancel").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Interrogate").first().scrollIntoViewIfNeeded();
  await shots("task-reviews-mobile");
  await interrogate(8431);
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("interrogate-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Launch agent").click();
  await dialog
    .getByText("dstack:interrogate", { exact: true })
    .first()
    .waitFor();
  // The panel of the PR starts both reviews without a task.
  await dialog.locator(".task-pr .row").first().click();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await shots("pr-reviews-light");
  await page.setViewportSize({ width: 390, height: 844 });
  await shots("pr-reviews-mobile");
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await interrogate(8431);
  assert.equal(await taskChoice.count(), 0);
  await shots("pr-interrogate-mobile");
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1500, height: 1000 });
  await shots("pr-interrogate-light");
  await profile.selectOption("reviewer");
  assert.equal(await dialog.getByText(/at least two more/).count(), 0);
  await button("Launch agent").click();
  await page.getByText("Demo · Agent launched").waitFor();
  await dialog.getByText("New agent").waitFor();
  await page.goBack();
  await dialog.waitFor({ state: "hidden" });
  await button("Dark mode").click();
  await page.goForward();
  await dialog.getByText("New agent").waitFor();
  await shots("task-dark");
  await button("Fix CI").click();
  assert.equal(await profile.inputValue(), "ci-fixer");
  await model.selectOption("demo-codex");
  await reasoning.selectOption("high");
  await button("Save defaults").click();
  await shots("launch-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press("Escape");
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.keyboard.press("Escape");
  await button("New agent").click();
  assert(await button("Launch agent").isDisabled());
  await taskChoice.selectOption("2000");
  await dialog.locator("summary").click();
  assert.match(await preview.innerText(), /2000/);
  await button("Cancel").click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Projects").click();
  await newProject("Asana");
  await dialog.getByRole("searchbox").fill("Autofill");
  await dialog.getByText("Autofill", { exact: true }).click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog.getByLabel("Workspace", { exact: true }).selectOption("ws-1");
  await shots("project-import");
  await button("Import project").click();
  await map.getByText("Smooth tab gestures").first().waitFor();
  await tabs.getByText("Attention").click();
  await board.getByText("Smooth tab gestures").waitFor();
  await board.getByText("#8430").waitFor();
  await feedback("Improve autofill on multi-step forms", "8430");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  assert.doesNotMatch(await board.innerText(), /Review tab restoration|#8431/);
  await button("Projects").click();
  await newProject("Asana");
  await dialog.getByText("Performance", { exact: true }).click();
  await dialog.getByLabel("Workspace name").fill("Startup research");
  await button("Create project").click();
  await map.getByText("Startup research", { exact: true }).waitFor();
  await map.getByText("Investigate slow startup on Android 14").waitFor();
  assert.equal(await map.getByText("Profile cold starts").count(), 0);
  await button("Projects").click();
  await newProject("Asana");
  await dialog
    .getByRole("searchbox")
    .fill("https://app.asana.com/1/99/project/200/task/9001");
  await dialog.getByText("Parent task", { exact: true }).waitFor();
  await shots("parent-search");
  await dialog.getByText("9001", { exact: true }).click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog.getByLabel("Workspace", { exact: true }).selectOption("ws-3");
  await button("Import project").click();
  await tabs.getByText("Subtasks").click();
  await map.getByText("Migrate privacy settings to Compose").waitFor();
  await rows
    .filter({ hasText: "Migrate privacy" })
    .getByText("Not working")
    .waitFor();
  assert.equal(await rows.getByText("Port privacy controls").count(), 0);
  await map.getByText("#8428", { exact: true }).waitFor();
  assert.equal(await map.getByText("Add a shortcut for new tabs").count(), 0);
  const child = "Review system theme colors";
  const grandchild = "Verify text contrast";
  const fold = map.getByRole("button", { name: /Subtasks of Migrate privacy/ });
  await map.getByText(grandchild, { exact: true }).waitFor();
  await fold.click();
  assert.equal(await map.getByText(grandchild).count(), 0);
  await map.getByRole("button", { name: /^Open 3/ }).click();
  await map.getByText(grandchild, { exact: true }).waitFor();
  assert.equal(await map.getByText(child, { exact: true }).count(), 0);
  await map.getByRole("button", { name: /^Completed 1/ }).click();
  await map.getByText(child, { exact: true }).click();
  await dialog.getByText("New agent").click();
  await dialog.getByText(/Prompt preview/).click();
  assert.doesNotMatch(await preview.innerText(), /Parent task|Child tasks/);
  await dialog.getByRole("checkbox").check();
  assert.match(
    await preview.innerText(),
    /Parent task 1003[\s\S]*Child tasks 9011/,
  );
  await dialog.getByRole("checkbox").uncheck();
  assert.doesNotMatch(await preview.innerText(), /Parent task|Child tasks/);
  await button("Cancel").click();
  await dialog.getByText(grandchild).click();
  await dialog.getByRole("heading", { name: grandchild }).waitFor();
  await page.keyboard.press("Escape");
  await map.getByRole("button", { name: /^All 4/ }).click();
  await fold.click();
  await map.getByText(grandchild, { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1500, height: 1000 });
  await shots("parent-dark");
  await button("Light mode").click();
  await shots("parent-light");
  await button("Projects").click();
  await newProject("Asana");
  await dialog.getByRole("searchbox").fill("9002");
  await dialog.getByText("9002", { exact: true }).click();
  await button("Create project").click();
  await map.getByText("No subtasks to display.").waitFor();

  // A project of GitHub Issues, from its page to a launch.
  await button("Projects").click();
  await map.getByRole("button", { name: /^notes/ }).click();
  await map.getByRole("button", { name: /^All 4/ }).waitFor();
  await rows
    .filter({ hasText: "Resolve edits made offline" })
    .getByText("#15", { exact: true })
    .waitFor();
  await shots("issues-light");
  await button("Dark mode").click();
  await shots("issues-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("issues-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await tabs.getByText("Pull requests").click();
  await map.getByText("Merge edits made offline").waitFor();
  assert.equal(await map.locator(".pull").count(), 2);
  await tabs.getByText("Tasks").click();
  await map.getByText("Export a note as Markdown").click();
  await dialog.getByText(/Opened by sample-reader/).waitFor();
  await page.keyboard.press("Escape");
  await map.getByText("Resolve edits made offline").click();
  assert.match(page.url(), /#projects\/notes\/tasks\/example%2Fnotes%2313$/);
  await page.reload();
  await dialog
    .getByRole("heading", { name: "Resolve edits made offline" })
    .waitFor();
  assert.equal(await dialog.getByText(/Opened by/).count(), 0);
  await dialog.getByText("Merge edits made offline").first().waitFor();
  await dialog.getByText("Sync notes between devices").first().waitFor();
  await dialog.getByText("Blocked by 1 task").waitFor();
  // Its pull request has no CI and no review.
  await dialog.getByText("sync-offline · No review").waitFor();
  await dialog.getByText("1 unresolved comment", { exact: true }).waitFor();
  assert.equal(await dialog.getByText(/\bCI\b|unknown/).count(), 0);
  await shots("issue-panel-dark");
  await dialog.getByText("New agent").click();
  assert.equal(await taskChoice.inputValue(), "example/notes#13");
  await dialog.getByRole("checkbox").check();
  await dialog.getByText(/Prompt preview/).click();
  assert.match(
    await preview.innerText(),
    /Read GitHub issue https:\/\/github\.com\/example\/notes\/issues\/13 with gh\.\n.*`Fixes #13`[\s\S]*Parent task example\/notes#12/,
  );
  await button("Launch agent").click();
  await dialog.getByText("dstack:auto", { exact: true }).first().waitFor();
  await page.keyboard.press("Escape");

  // Both trackers together, where numbers name their repository.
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
  await shots("my-tasks-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await state("Audit background sync retries").isVisible());
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("my-tasks-mobile");
  await map.getByText("Audit background sync retries").click();
  await dialog.locator(".relation").waitFor();
  await dialog.getByText("Ducky could not check 1 task.").waitFor();
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("blocked-details-mobile");
  await button("Run with dstack").click();
  await dialog
    .locator(".blocked-by")
    .getByText("Ducky could not check 1 task.")
    .waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1500, height: 1000 });
  // A task opened outside its project shows the comments too.
  await map.getByText("Resolve edits made offline").click();
  await dialog.getByText("1 unresolved comment", { exact: true }).waitFor();
  await shots("linked-comments-dark");
  await page.keyboard.press("Escape");
  await map.getByText("Sync notes between devices").click();
  await button("Run with dstack").click();
  assert.match(await preview.textContent(), /issues\/12 with gh/);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "notes #15" }).waitFor();
  await map.locator(".pull").filter({ hasText: "android #8431" }).waitFor();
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
  await shots("pulls-dark");
  // The feed narrows the list, so the width of the window does not decide.
  await page.locator("article").waitFor();
  for (const width of [1220, 1300, 1001]) {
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
    if (width === 1220) await shots("pulls-feed");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert(await count.isVisible());
  assert(await count.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("pulls-mobile");
  await busy.click();
  await dialog.getByText("Linked work").waitFor();
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("pull-agents-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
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
      ["running", "running", "idle"],
    ],
  );
  await shots("pull-agents-dark");
  await page.keyboard.press("Escape");
  await map.locator(".pull").filter({ hasText: "notes #15" }).click();
  await dialog.getByText("notes #15", { exact: true }).waitFor();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // Approval is enough without CI, on the board, in the total and in the list.
  await button("Attention").click();
  const lane = board
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name: /^Approved/ }) });
  const ready = lane.getByRole("button").filter({ hasText: "notes #16" });
  await ready.getByText("Approved", { exact: true }).waitFor();
  assert.equal(await ready.locator(".checks").count(), 0);
  const total = await lane.getByRole("button").count();
  await shots("approved-dark");
  await button("Overview").click();
  await map
    .locator(".summaries")
    .getByRole("button", { name: "Approved " + total })
    .click();
  await map.locator(".pull").filter({ hasText: "notes #16" }).waitFor();
  assert.equal(await map.locator(".pull").count(), total);

  await button("Projects").click();
  await newProject("GitHub Issues");
  await dialog.getByText(/Issues of example\/android/).waitFor();
  assert.equal(await dialog.getByRole("searchbox").count(), 0);
  assert.equal(
    await dialog.getByLabel("Workspace name").inputValue(),
    "android",
  );
  await shots("new-project-github-dark");
  await dialog.getByLabel("Asana", { exact: true }).check();
  assert.equal(await dialog.getByLabel("Workspace name").count(), 0);
  await dialog.getByLabel("Project", { exact: true }).selectOption("notes");
  assert(await dialog.getByLabel("GitHub Issues").isChecked());
  await dialog.getByText(/already linked/).waitFor();
  assert(await button("Create project").isDisabled());
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("new-project-github-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await dialog.getByLabel("Project", { exact: true }).selectOption("mobile");
  await button("Create project").click();
  await map.getByText("No tasks to display.").waitFor();
  await button("Light mode").click();

  // A pull request whose worktree is free, and one whose worktree is taken.
  await page.goto(base + "/?demo#projects/browser");
  await page.reload();
  await button("Dark mode").click();
  const worktree = dialog.getByRole("combobox", {
    name: "Worktree",
    exact: true,
  });
  const launchOn = async (number) => {
    await tabs.getByText("Pull requests").click();
    await map.locator(".pull").filter({ hasText: number }).click();
    await dialog.getByRole("button", { name: "New agent" }).click();
    await dialog.getByText(/Prompt preview/).click();
  };
  const sharing = /This worktree is shared with other agents/;
  await launchOn("#8431");
  await dialog.getByText("An agent is working there.").waitFor();
  assert.equal(await worktree.inputValue(), "new");
  assert(await worktree.locator("option[value=shared]").isDisabled());
  assert.doesNotMatch(await preview.innerText(), sharing);
  await shots("worktree-taken-dark");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await launchOn("#8426");
  await dialog.getByText("Until this agent finishes").waitFor();
  assert.equal(await worktree.inputValue(), "shared");
  assert.match(await preview.innerText(), sharing);
  await shots("worktree-shared-dark");
  await dialog.getByLabel("Orchestrator").selectOption("orca");
  await dialog.getByText("Orca does not know this worktree.").waitFor();
  assert.equal(await worktree.inputValue(), "new");
  await shots("worktree-unknown-dark");
  await dialog.getByLabel("Orchestrator").selectOption("paseo");
  await dialog.getByText("Until this agent finishes").waitFor();
  await worktree.selectOption("new");
  assert.doesNotMatch(await preview.innerText(), sharing);
  assert.equal(await dialog.getByText("Until this agent").count(), 0);
  await worktree.selectOption("shared");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await worktree.scrollIntoViewIfNeeded();
  await shots("worktree-shared-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Launch agent").click();
  await dialog.waitFor({ state: "hidden" });
  await tabs.getByText("Agents").click();
  await map.locator(".agent").filter({ hasText: "Review fixer" }).click();
  await dialog.getByText("Shares its worktree with").waitFor();
  await dialog
    .locator(".line")
    .filter({ hasText: "Review tab restoration" })
    .getByText("Paseo")
    .waitFor();
  await shots("worktree-neighbours-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("worktree-neighbours-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.keyboard.press("Escape");
  await launchOn("#8426");
  await dialog.getByText("An agent is working there.").waitFor();
  await button("Cancel").click();
  await page.keyboard.press("Escape");

  // A stack in merge order, and the pull requests that are stuck.
  const wide = () => page.setViewportSize({ width: 1500, height: 1000 });
  const narrow = () => page.setViewportSize({ width: 390, height: 844 });
  const fits = (area) =>
    area.evaluate((el) => el.scrollWidth <= el.clientWidth);
  await page.goto(base + "/?demo");
  await page.reload();
  await button("Pull requests").click();
  const stack = map.getByRole("group");
  await stack
    .getByText("Stack · 4 pull requests · Merge from the top")
    .waitFor();
  assert.equal(await stack.count(), 1);
  const order = (await stack.locator(".pull").allInnerTexts()).map((text) =>
    text.match(/#\d+/g),
  );
  assert.deepEqual(order, [
    ["#8422"],
    ["#8423", "#8422"],
    ["#8424", "#8423"],
    ["#8425", "#8424"],
  ]);
  await stack.scrollIntoViewIfNeeded();
  await shots("stack-dark");
  await button("Light mode").click();
  await shots("stack-light");
  await button("Dark mode").click();
  await narrow();
  assert(await fits(map));
  await stack.scrollIntoViewIfNeeded();
  await shots("stack-mobile");
  await wide();
  await map.getByRole("searchbox").fill("#8424");
  await stack
    .getByText("Stack · 1 of 4 pull requests · Merge #8422 first")
    .waitFor();
  // A list with only a stack uses two lines too when the feed narrows it.
  await page.setViewportSize({ width: 1220, height: 1000 });
  const top = (part) =>
    stack.locator(part).evaluate((el) => el.getBoundingClientRect().top);
  assert((await top(".pull .status")) > (await top(".pull .checks")) + 10);
  await wide();
  await map.getByRole("searchbox").clear();

  await stack.locator(".pull").nth(1).click();
  const neighbour = (relation) =>
    dialog.locator(".neighbour").filter({ hasText: relation });
  await dialog.getByText("tabs/previews → tabs/model").waitFor();
  await neighbour("Next in the stack").getByText("#8424").waitFor();
  await neighbour("Builds on").click();
  await dialog
    .getByRole("heading", { name: "Move tabs to a shared model" })
    .waitFor();
  assert.equal(await neighbour("Builds on").count(), 0);
  await dialog.getByText("Has conflicts", { exact: true }).waitFor();
  await neighbour("Next in the stack").click();
  await dialog
    .getByRole("heading", { name: "Save a preview of each tab" })
    .waitFor();
  await shots("stack-panel-dark");
  await narrow();
  assert(await fits(dialog));
  await shots("stack-panel-mobile");
  await page.keyboard.press("Escape");
  await wide();

  await button("Attention").click();
  const needsYou = board
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name: /^Needs you/ }) });
  await needsYou.getByText("Has conflicts · Changes requested").waitFor();
  const quiet = needsYou
    .getByRole("button")
    .filter({ hasText: "No activity for 12 days" });
  await shots("stuck-attention-dark");
  await narrow();
  assert(await fits(map));
  await quiet.scrollIntoViewIfNeeded();
  await shots("stuck-attention-mobile");
  await wide();
  await quiet.click();
  await dialog.getByText("No activity for 12 days").waitFor();
  await dialog.getByRole("button", { name: /^Hide/ }).click();
  await page.getByText(/^Demo · .*is hidden until/).waitFor();
  await dialog
    .getByRole("heading", { name: "Try a shorter address bar" })
    .waitFor();
  assert.equal(await dialog.getByText(/No activity for/).count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await quiet.count(), 0);

  // From a project that has only one pull request of the stack.
  await button("Projects").click();
  await newProject("GitHub Issues");
  await button("Create project").click();
  await map.getByText("No tasks to display.").waitFor();
  await button("Projects").click();
  await newProject("Asana");
  await dialog.getByRole("searchbox").fill("Autofill");
  await dialog.getByText("Autofill", { exact: true }).click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog.getByLabel("Workspace", { exact: true }).selectOption("ws-1");
  await button("Import project").click();
  await tabs.getByText("Pull requests").click();
  assert.equal(await stack.count(), 0);
  await map.locator(".pull").filter({ hasText: "#8424" }).click();
  await neighbour("Builds on").click();
  await dialog
    .getByRole("heading", { name: "Save a preview of each tab" })
    .waitFor();
  // Its agent starts in the project it belongs to, not in the one on screen.
  await button("Review PR").click();
  await dialog.getByText("Browser · example/android").waitFor();
  await button("Launch agent").click({ trial: true });
  await button("Cancel").click();
  await neighbour("Next in the stack").click();
  await dialog.getByRole("heading", { name: "Show tabs in a grid" }).waitFor();
  // Its task is in another project too, so it opens here without a new address.
  const address = page.url();
  const linkedRow = (kind) =>
    dialog.locator(".row").filter({ hasText: new RegExp("^" + kind) });
  await neighbour("Builds on").click();
  await linkedRow("Task").click();
  await dialog
    .getByRole("heading", { name: "Add shortcuts to the downloads screen" })
    .waitFor();
  assert.equal(page.url(), address);
  await linkedRow("Agent").first().click();
  await button("New agent").last().click();
  await button("Launch agent").click();
  await page.getByText("Demo · Agent launched").waitFor();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(page.url(), address);

  // Forgotten work, and the worktrees that nobody needs any more.
  await button("Worktrees").click();
  await page.reload();
  await map.getByRole("heading", { name: "Worktrees" }).waitFor();
  const group = (title) =>
    map.locator("section").filter({
      has: page.getByRole("heading", { name: new RegExp("^" + title) }),
    });
  assert.deepEqual(
    await map.getByRole("heading", { level: 2 }).allInnerTexts(),
    [
      "At risk\n2",
      "Unknown\n1",
      "Folder missing\n2",
      "Safe to remove\n3",
      "Waiting\n1",
      "In progress\n1",
      "Kept\n1",
    ],
  );
  const inGroup = async (title, ...texts) => {
    for (const text of texts) await group(title).getByText(text).waitFor();
  };
  await inGroup("At risk", "3 files not committed", "2 commits not on GitHub");
  await inGroup("Unknown", "Ducky could not read its files.");
  await inGroup("Folder missing", /^No branch/);
  await inGroup("Waiting", "#16 Write notes as Markdown files");
  await inGroup("Kept", "This is the main checkout.");
  // Only the removable rows and the two "Select all" have a checkbox.
  assert.equal(await map.getByRole("checkbox").count(), 6);
  await shots("worktrees-dark");
  await group("In progress").getByText("Restore focus on reopen").click();
  await dialog.getByText("Restore focus on reopen").first().waitFor();
  await page.keyboard.press("Escape");
  await map.getByRole("searchbox").fill("tab-colors");
  assert.equal(await map.locator(".worktree b").count(), 1);
  await map.getByRole("searchbox").clear();
  await group("Safe to remove").getByLabel("search-in-notes").check();
  await button("Remove 1 worktree").waitFor();
  await group("Safe to remove").getByLabel("Select all").check();
  await group("Folder missing").getByLabel("perf/startup-trace").check();
  await shots("worktrees-selected-dark");
  await button("Remove 4 worktrees").click();
  for (const text of [
    "Remove 4 worktrees?",
    "/work/worktrees/notes-search",
    "/work/old/android-startup",
    /Everything in these folders is deleted, with the files that Git ignores/,
    "Paseo and Orca also close the agents and terminals there.",
    "The branches stay.",
    /Git only forgets this entry.*git worktree repair/,
  ])
    await dialog.getByText(text).waitFor();
  await shots("worktrees-confirm-dark");
  await page.keyboard.press("Escape");
  assert.equal(await map.locator(".worktree b").count(), 11);
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("worktrees-mobile");
  await group("Safe to remove").scrollIntoViewIfNeeded();
  await shots("worktrees-selected-mobile");
  await button("Remove 4 worktrees").click();
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("worktrees-confirm-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Confirm removal").click();
  await map.getByText("Removing…").waitFor();
  await page.getByText("Demo · 3 of 4 worktrees removed").waitFor();
  const result = map
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Result/ }) });
  assert.equal(await result.getByText("Removed", { exact: true }).count(), 3);
  await result
    .locator(".row")
    .filter({ hasText: "ui/tab-colors" })
    .getByText("It has a new file that is not committed.")
    .waitFor();
  assert.equal(await group("Safe to remove").count(), 0);
  await group("In progress").getByText("ui/tab-colors").waitFor();
  await shots("worktrees-result-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await map.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shots("worktrees-result-mobile");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await button("Light mode").click();
  await shots("worktrees-result-light");
  await button("Dismiss").click();
  assert.equal(await result.count(), 0);
  await page.reload();
  await group("Safe to remove").getByLabel("Select all").check();
  await shots("worktrees-light");
  await button("Remove 3 worktrees").click();
  await shots("worktrees-confirm-light");
  await page.keyboard.press("Escape");

  // Sending the work of a finished agent.
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2312");
  await page.reload();
  // Takes the same view on a phone and in both themes.
  const views = async (name) => {
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await shots(name + "-" + theme);
      await page.setViewportSize({ width: 390, height: 844 });
      assert(await fits(dialog));
      await shots(name + "-mobile-" + theme);
      await page.setViewportSize({ width: 1500, height: 1000 });
    }
  };
  const draft = dialog.getByLabel("Open as a draft");
  await button("Open PR").waitFor();
  await views("publish-task");
  await button("Open PR").click();
  await dialog.getByText("sync-notes", { exact: true }).waitFor();
  await dialog
    .locator(".line")
    .filter({ hasText: "Changed files" })
    .getByText("3", { exact: true })
    .waitFor();
  assert.match(
    await preview.innerText(),
    /against `main`, ready for review[\s\S]*^Fixes #12$/m,
  );
  assert(await preview.evaluate((el) => el.scrollHeight <= el.clientHeight));
  assert(!(await draft.isChecked()));
  assert.equal(await dialog.getByText("will not link one").count(), 0);
  await draft.check();
  assert.match(await preview.innerText(), /as a draft/);
  await views("publish-confirm");
  await button("Cancel").click();
  assert.equal(await dialog.getByText("Request sent").count(), 0);
  await button("Open PR").click();
  await draft.check();
  await button("Send").click();
  await page.getByText("Demo · Request sent").waitFor();
  await dialog.getByText("Request sent", { exact: true }).waitFor();
  assert.equal(await button("Open PR").count(), 0);
  await views("publish-sent");
  // The agent stops before it pushes.
  await dialog.locator(".session .row").first().click();
  await button("Stop").click();
  await button("Confirm stop").click();
  await dialog.getByText("Not pushed", { exact: true }).waitFor();
  await button("Open PR").click();
  assert(await draft.isChecked());
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await map.getByText("View all").click();
  await board.getByText("Not pushed").waitFor();
  await shots("publish-attention");
  await board.getByText("Sync notes between devices").first().click();
  await button("Open PR").waitFor();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Overview" }).click();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox").fill("Port privacy controls");
  await dialog.getByText("Port privacy controls", { exact: true }).click();
  await button("Push to #8428").waitFor();
  await views("publish-agent");
  await button("Push to #8428").click();
  assert.match(await preview.innerText(), /update pull request #8428/);
  assert.equal(await draft.count(), 0);
  await views("publish-push");
  // Cancel returns to the agent.
  await button("Cancel").click();
  await dialog
    .getByRole("heading", { name: "Port privacy controls" })
    .waitFor();
  await button("Push to #8428").click();
  await button("Send").click();
  await dialog.getByText("Request sent", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(requests, []);
  await page.goto(base);
  await page.getByRole("alert").waitFor();
  assert(requests.some((r) => r.endsWith("/api/snapshot")));
  const linkedOnly = {
    id: "567",
    title: "Linked only",
    url: "",
    linkedOnly: true,
  };
  const synthetic = {
    agents: [
      {
        id: "sample1",
        orchestrator: "paseo",
        canStop: true,
        canOpen: false,
        url: "paseo://h/local/agent/sample1",
        title: "Test session",
        provider: "codex",
        status: "running",
        updatedAt: new Date().toISOString(),
      },
    ],
    tasks: [{ id: "123", title: "Synthetic task", url: "" }, linkedOnly],
    prs: [],
    issues: [
      {
        id: "sample",
        title: "Crash sample",
        kind: "crash",
        details: "Sample details",
      },
    ],
    errors: { github: "Unavailable" },
    csrf: "example",
    sources: [
      {
        orchestrators: ["paseo"],
        id: "p1",
        name: "Android",
        enabled: true,
        canStart: true,
        workspaceCount: 0,
        workspaces: [],
      },
    ],
    projects: [],
  };
  const mutations = [];
  await page.route("**/api/**", (route) => {
    const req = route.request();
    if (req.url().endsWith("/api/snapshot"))
      return route.fulfill({ json: synthetic });
    if (req.url().includes("/api/accounts?"))
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (req.url().includes("/api/models?"))
      return route.fulfill({
        json: [
          { id: "sample-model", model: "Sample", thinkingOptionIds: ["low"] },
        ],
      });
    if (req.url().includes("/api/trace?"))
      return route.fulfill({ json: { trace: "Sample text" } });
    if (req.url().endsWith("/api/action") && req.method() === "POST") {
      mutations.push([req.headers()["x-ducky-token"], req.postDataJSON()]);
      return route.fulfill({ json: { id: "example" } });
    }
    return route.abort();
  });
  await page.reload();
  const main = page.getByRole("main");
  await main.getByText(/Source notices/).waitFor();
  await main.getByText("Crash sample").click();
  await button("Sample report").click();
  await dialog.getByText("Sample text").waitFor();
  await page.keyboard.press("Escape");
  await main.getByText("Test session").click();
  assert.equal(await dialog.getByRole("textbox").count(), 0);
  assert.equal(
    await dialog
      .getByRole("link", { name: "Open in Paseo" })
      .getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await button("Stop").click();
  assert.equal(mutations.length, 0);
  await button("Confirm stop").click();
  await button("My tasks").click();
  assert.equal(await main.getByText("Linked only").count(), 0);
  await main.getByText("Synthetic task").click();
  await button("Run with dstack").click();
  await model.selectOption("sample-model");
  await reasoning.selectOption("low");
  const globalPrompt = await dialog.locator("pre").textContent();
  assert.match(globalPrompt, /\$dstack:auto[\s\S]*Asana task 123/);
  await button("Start run").click();
  await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  assert.deepEqual(mutations, [
    ["example", { type: "stop", id: "sample1" }],
    [
      "example",
      {
        type: "start",
        taskId: "123",
        orchestrator: "paseo",
        account: "one",
        requestId: mutations[1][1].requestId,
        instructions: "",
        provider: "codex",
        profile: "auto",
        model: "sample-model",
        reasoning: "low",
        prompt: globalPrompt,
      },
    ],
  ]);
  const projectId = crypto.randomUUID();
  const project = {
    id: projectId,
    name: "Example project",
    repository: "example/android",
    workspaceName: "Example",
    workspaceId: "demo",
    sourceId: "p1",
    tasks: { tracker: "asana", kind: "project", id: "345" },
  };
  synthetic.projects = [project];
  const scoped = {
    ...synthetic,
    agents: [
      {
        ...synthetic.agents[0],
        status: "done",
        unread: true,
        workspace: { id: "demo", name: "Example" },
        taskLinks: [
          { taskId: "123", via: "agent" },
          { taskId: "567", via: "branch" },
        ],
      },
      {
        ...synthetic.agents[0],
        id: "other",
        title: "Unlinked session",
        url: undefined,
      },
      {
        ...synthetic.agents[0],
        id: "done",
        taskId: "789",
        title: "Finished without PR",
        status: "done",
        unread: true,
        url: undefined,
      },
    ],
    tasks: [
      linkedOnly,
      {
        id: "123",
        title: "Example task",
        url: "https://app.asana.com/0/0/123",
      },
      { id: "456", title: "Second task", url: "" },
      { id: "789", title: "Third task", url: "" },
    ],
    assignments: [],
    errors: {},
    prs: [
      {
        number: 42,
        baseRefName: "develop",
        isCrossRepository: false,
        title: "Shared PR",
        url: "https://github.com/example/android/pull/42",
        branch: "demo",
        taskIds: ["123", "456"],
        headRefOid: "a".repeat(40),
        ci: "failed",
        review: "pending",
      },
    ],
  };
  const launches = [];
  await page.route("**/api/projects/**", (route) =>
    route.fulfill({
      json: route.request().url().endsWith("/tasks/123")
        ? {
            task: {
              ...scoped.tasks[1],
              description: "Private Asana description",
            },
            prs: scoped.prs,
          }
        : scoped,
    }),
  );
  await page.route("**/api/launch", (route) => {
    const req = route.request();
    assert.equal(req.headers()["x-ducky-token"], "example");
    const launch = req.postDataJSON();
    launches.push(launch);
    if (launches.length === 1)
      return route.fulfill({
        status: 503,
        json: { error: "Test interruption." },
      });
    const assignment = {
      ...launch,
      status: "uncertain",
      createdAt: new Date().toISOString(),
    };
    if (launches.length > 2) {
      assignment.status = "started";
      assignment.agentId = launch.existingAgentId ?? "fresh";
      if (launch.existingAgentId) {
        const session = scoped.agents.find(
          (a) => a.id === launch.existingAgentId,
        );
        Object.assign(session, {
          status: "running",
          unread: false,
          prNumber: launch.prNumber,
        });
      } else {
        scoped.agents.push({
          ...synthetic.agents[0],
          id: "fresh",
          title: "New review fixer",
          url: "paseo://h/local/agent/fresh",
          prNumber: launch.prNumber,
          workspace: { id: "fresh", name: "Fresh run" },
        });
      }
    }
    scoped.assignments.push(assignment);
    return route.fulfill({ json: { assignment } });
  });
  await page.goto(base + "/#projects/" + projectId + "/tasks/123");
  await page.reload();
  await dialog.getByRole("link", { name: "Open Asana" }).waitFor();
  assert.equal(await dialog.getByText("Private Asana description").count(), 0);
  const nativeLink = (scope) =>
    scope.getByRole("link", { name: "Open in Paseo" });
  assert.equal(
    await nativeLink(dialog).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await unread.getByText("Linked only").waitFor();
  await unread.getByText("Example task").waitFor();
  assert.equal(await rows.getByText("Linked only").count(), 0);
  await shots("linked-session");
  await dialog.getByText("New agent").click();
  assert.equal(
    await dialog.getByRole("option", { name: "Linked only" }).count(),
    0,
  );
  await dialog.getByText(/Prompt preview/).click();
  const prompt = await preview.innerText();
  assert.match(prompt, /123[\s\S]*example\/android/);
  assert(!prompt.includes("Private Asana description"));
  assert.equal(launches.length, 0);
  await button("Launch agent").click();
  await dialog.getByText(/Test interruption/).waitFor();
  await button("Launch agent").click();
  await dialog.getByText(/Unconfirmed/).waitFor();
  assert.equal(launches.length, 2);
  assert.deepEqual(launches[0], launches[1]);
  assert.equal(launches[0].projectId, projectId);
  assert.equal(launches[0].taskId, "123");
  assert.equal(launches[0].existingAgentId, undefined);
  assert.equal(launches[0].prompt, prompt);
  await page.reload();
  await dialog.getByText(/Unconfirmed/).waitFor();
  await page.keyboard.press("Escape");
  await tabs.getByText("Attention").click();
  assert.equal(
    await nativeLink(board).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  assert.equal(await card("Unlinked session").getByRole("button").count(), 1);
  await working.getByText("Unlinked session").waitFor();
  await inspectCard("Finished without PR");
  await dialog.getByText("New agent").click();
  assert.equal(await taskChoice.inputValue(), "789");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await feedback("Shared PR", "42");
  await model.selectOption("sample-model");
  await reasoning.selectOption("low");
  await shots("pr-feedback-new");
  const freshPrompt = await preview.innerText();
  await button("Launch agent").click();
  await working.getByText("New review fixer").waitFor();
  assert.equal(launches.length, 3);
  assert.equal(launches[2].projectId, projectId);
  assert.equal(launches[2].taskId, undefined);
  assert.equal(launches[2].existingAgentId, undefined);
  assert.equal(launches[2].prNumber, 42);
  assert.equal(launches[2].revision, "a".repeat(40));
  assert.equal(launches[2].model, "sample-model");
  assert.equal(launches[2].reasoning, "low");
  assert.equal(launches[2].profile, "review-fixer");
  assert.equal(launches[2].prompt, freshPrompt);
  assert.equal(
    await nativeLink(card("New review fixer")).getAttribute("href"),
    "paseo://h/local/agent/fresh",
  );
  await feedback("Shared PR", "42", true);
  assert(await button("Send to agent").isDisabled());
  const existing = dialog.getByLabel("Existing agent");
  await existing.selectOption("sample1");
  assert.equal(await existing.getByText(/Unlinked session/).count(), 0);
  await dialog.getByText(/Prompt preview/).click();
  const reusePrompt = await preview.innerText();
  assert.match(
    reusePrompt,
    /pull\/42[\s\S]*comments[\s\S]*verification succeeds[\s\S]*push/i,
  );
  await shots("pr-feedback-reuse");
  await button("Send to agent").click();
  await working.getByText("Test session").waitFor();
  assert.equal(launches.length, 4);
  assert.equal(launches[3].existingAgentId, "sample1");
  assert.equal(launches[3].profile, "review-fixer");
  assert.equal(launches[3].prompt, reusePrompt);
  assert.equal(launches[3].model, undefined);
  assert.equal(await card("Test session").count(), 1);
  assert.equal(
    await nativeLink(card("Test session")).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await board.getByText("Shared PR").waitFor();
  await shots("working-light");
  await button("Dark mode").click();
  await shots("working-dark");
  await inspectCard("Shared PR");
  assert(
    await dialog.getByRole("button", { name: "Reuse agent" }).isDisabled(),
  );
  await shots("pr-panel-dark");
  await page.keyboard.press("Escape");
  await tabs.getByText("Agents").click();
  await map.getByText("Linked only").waitFor();
  await map.getByText("Example task").waitFor();
  await shots("linked-agents");
  // A planned agent, from its form to its start. Nothing leaves the browser.
  const later = await browser.newPage({
    viewport: { width: 1500, height: 1000 },
  });
  later.on("pageerror", (e) => failures.push(e.message));
  later.setDefaultTimeout(5000);
  const planRequests = [];
  await later.route("**/api/**", (route) => {
    planRequests.push(route.request().url());
    return route.abort();
  });
  const planButton = (name, within = later) =>
    within.getByRole("button", { name, exact: true });
  const planShot = (name) =>
    later.screenshot({ path: folder + "/plans-" + name + ".png" });
  const inside = (target) =>
    target.evaluate((el) => el.scrollWidth <= el.clientWidth);
  const phone = { width: 390, height: 844 };
  const desk = { width: 1500, height: 1000 };
  const home = later.getByRole("main");
  const sheet = later.getByRole("dialog");
  const waiting = later
    .locator("section")
    .filter({ has: later.getByRole("heading", { name: /^Planned agents/ }) });
  const urgent = later
    .locator("section")
    .filter({ has: later.getByRole("heading", { name: /^Needs attention/ }) });
  const agentRow = (title) =>
    home.locator(".row.agent").filter({ hasText: title });
  const overview = () => planButton("Overview").click();
  async function openPlan(title) {
    await waiting.locator(".row").filter({ hasText: title }).click();
    await sheet.getByText("Approved prompt").waitFor();
  }
  await later.goto(base + "/?demo");
  await waiting
    .getByText("When the agent “Downloads shortcuts” finishes")
    .waitFor();
  await waiting.getByText("Waiting", { exact: true }).waitFor();
  await later.evaluate(() => document.fonts.ready);
  await waiting.scrollIntoViewIfNeeded();
  await planShot("overview-dark");
  await planButton("Light mode").click();
  await planShot("overview-light");
  await planButton("Dark mode").click();
  await later.setViewportSize(phone);
  await waiting.scrollIntoViewIfNeeded();
  assert(await inside(home));
  await planShot("overview-mobile");
  await later.setViewportSize(desk);

  // Its panel shows what was approved.
  await openPlan("Add a shortcut for new tabs");
  await sheet.getByText("Reuse the shortcut dialog").waitFor();
  for (const text of ["Codex", "demo-codex", "high", "dstack:auto"])
    await sheet.getByText(text, { exact: true }).waitFor();
  await planShot("panel-dark");

  // The form starts from the plan and saves another one in its place.
  await planButton("Change").click();
  const field = (name) => sheet.getByRole("combobox", { name, exact: true });
  const notes = sheet.getByLabel(/^Instructions/);
  // The project page has just opened, so its tasks arrive after the form.
  await field("Task")
    .locator("option:checked", { hasText: "Add a shortcut for new tabs" })
    .waitFor({ state: "attached" });
  assert.equal(await field("Task").inputValue(), "2000");
  assert.equal(await field("Model").inputValue(), "demo-codex");
  assert.equal(await field("Reasoning").inputValue(), "high");
  assert.equal(await field("Start when").inputValue(), "agent");
  assert.equal(await field("Agent to wait for").inputValue(), "demo-4");
  await notes.fill("Use the new dialog.");
  await planButton("Save plan").click();
  await sheet.waitFor({ state: "detached" });
  assert.equal(await waiting.locator(".plan").count(), 1);
  await openPlan("Add a shortcut for new tabs");
  await sheet.getByText("Use the new dialog.").waitFor();
  await planButton("Close").click();

  // A new plan needs a condition, and offers what blocks the task first.
  await later.goto(base + "/?demo#projects/browser/tasks/2001");
  await planButton("New agent", sheet).click();
  await sheet.getByLabel("Start later").check();
  assert.equal(await field("Start when").inputValue(), "task");
  assert.equal(await field("Task to wait for").inputValue(), "2000");
  await field("Start when").selectOption("agent");
  assert(await planButton("Plan agent").isDisabled());
  const offered = await field("Agent to wait for").innerText();
  assert.match(offered, /Profile cold starts/);
  // It is at rest, so there is nothing to wait for.
  assert.doesNotMatch(offered, /Check password handoff/);
  await field("Start when").selectOption("pr");
  assert(await planButton("Plan agent").isDisabled());
  await field("Pull request to wait for").selectOption("8431");
  await planButton("Plan agent").click({ trial: true });
  await sheet.getByLabel("Start later").scrollIntoViewIfNeeded();
  await planShot("form-dark");
  await later.setViewportSize(phone);
  assert(await inside(sheet));
  await sheet.getByLabel("Start later").scrollIntoViewIfNeeded();
  await planShot("form-mobile");
  await later.setViewportSize(desk);
  await field("Profile").selectOption("review-fixer");
  await sheet.getByText("it cannot be planned").waitFor();
  assert.equal(await sheet.getByLabel("Start later").count(), 0);
  assert.equal(await planButton("Plan agent").count(), 0);
  await field("Profile").selectOption("auto");
  await planButton("Plan agent").click();
  await waiting.getByText("When #8431").waitFor();
  assert.equal(await waiting.locator(".plan").count(), 2);

  // A pause holds a plan whose condition is met. It starts after the pause.
  const toggle = later.getByRole("switch", { name: /Start planned agents/ });
  await planButton("Settings").click();
  await toggle.click();
  await later.getByText("Paused", { exact: true }).waitFor();
  await toggle.scrollIntoViewIfNeeded();
  await planShot("settings-dark");
  await overview();
  await waiting.getByText("Planned starts are paused. Nothing").waitFor();
  await openPlan("Let people edit shortcuts");
  await planButton("Simulate: condition met").click();
  await waiting
    .getByText("Planned starts are paused.", { exact: true })
    .waitFor();
  assert.equal(await agentRow("dstack:auto").count(), 0);
  await planShot("paused-dark");
  await planButton("Settings").click();
  await toggle.click();
  await overview();
  await agentRow("dstack:auto").getByText("running").waitFor();
  assert.equal(await waiting.locator(".plan").count(), 1);

  // An agent that was stopped did not finish, so its plan needs the owner.
  await agentRow("Downloads shortcuts").click();
  await planButton("Stop").click();
  await planButton("Confirm stop").click();
  await urgent.getByText("Plan · Not started").waitFor();
  await urgent.getByText("The agent it waited for was stopped.").waitFor();
  await planShot("attention-dark");
  await later.setViewportSize(phone);
  assert(await inside(home));
  await planShot("attention-mobile");
  await later.setViewportSize(desk);
  await planButton("Attention").click();
  await later
    .locator(".board button")
    .filter({ hasText: "The agent it waited for was stopped." })
    .click();
  assert.equal(await planButton("Simulate: condition met").count(), 0);
  await planShot("stopped-panel-dark");
  await planButton("Start now").click();
  await overview();
  assert.equal(await waiting.count(), 0);
  assert.equal(await agentRow("dstack:auto").count(), 2);

  // Cancel removes a plan and starts nothing.
  await later.reload();
  await overview();
  await planButton("Cancel plan", waiting).click();
  await waiting.waitFor({ state: "detached" });
  assert.equal(await agentRow("dstack:auto").count(), 0);
  assert.deepEqual(planRequests, []);
  await later.close();
  console.log("a planned agent waits, pauses, starts, changes and cancels");
  // A request that failed is sent again with the same ID.
  const unsent = {
    repository: "example/android",
    branch: "topic",
    base: "develop",
    files: 2,
    draft: false,
  };
  const sender = {
    ...scoped.agents.find((a) => a.id === "done"),
    unsent,
  };
  synthetic.agents = [sender];
  const sends = [];
  await page.route("**/api/publish", (route) => {
    const sent = route.request().postDataJSON();
    sends.push(sent);
    if (sends.length === 1)
      return route.fulfill({
        status: 409,
        json: { error: "Test refusal. Ducky sent nothing." },
      });
    const publication = {
      requestId: sent.requestId,
      agentId: sent.agentId,
      sourceId: "p1",
      draft: sent.draft,
      status: "uncertain",
      createdAt: new Date().toISOString(),
      previousUpdate: sent.updatedAt,
    };
    synthetic.publications = [publication];
    return route.fulfill({ json: { publication } });
  });
  await page.reload();
  await map.getByText("Finished without PR").first().click();
  await button("Open PR").click();
  await dialog.getByText("will not link one").waitFor();
  await views("publish-no-task");
  const request = await preview.innerText();
  await button("Send").click();
  await dialog.getByText("Test refusal. Ducky sent nothing.").waitFor();
  await button("Send").click();
  await dialog
    .getByText("Not confirmed. Check the agent in Paseo before you send again.")
    .waitFor();
  assert(await button("Open PR").isDisabled());
  assert.deepEqual(sends[0], sends[1]);
  assert.deepEqual(sends[0], {
    requestId: sends[0].requestId,
    agentId: "done",
    updatedAt: sender.updatedAt,
    draft: false,
    prompt: request,
  });
  await shots("publish-uncertain");
  sender.unsent = { ...unsent, blocked: "Another agent is working." };
  synthetic.publications = [];
  await page.reload();
  await map.getByText("Finished without PR").first().click();
  await dialog.getByText("Another agent is working.").waitFor();
  assert(await button("Open PR").isDisabled());
  await shots("publish-blocked");
  await page.keyboard.press("Escape");
  if (process.env.DUCKY_LIVE_READ === "1") {
    const live = await browser.newPage();
    live.on("pageerror", () => failures.push("Live render failed"));
    await live.route("**/*", (route) => {
      const req = route.request();
      return req.method() === "GET" && new URL(req.url()).origin === base
        ? route.continue()
        : route.abort();
    });
    const snapshot = live.waitForResponse(
      (r) => r.url() === base + "/api/snapshot",
      { timeout: 90000 },
    );
    await live.goto(base);
    const response = await snapshot;
    assert.equal(response.status(), 200);
    const initialData = await response.json();
    if (initialData.agents.some((a) => a.url?.startsWith("paseo://"))) {
      const session = nativeLink(live.getByRole("main"));
      await session.first().waitFor();
      const url = await session.first().getAttribute("href");
      assert(initialData.agents.some((a) => a.url === url));
      console.log("Live Paseo session link verified without opening the agent");
    }
    if (initialData.projects?.length) {
      const linked = initialData.projects[0];
      const root = base + "/api/projects/" + linked.id;
      const projectResponse = live.waitForResponse(root, { timeout: 90000 });
      await live.goto(base + "/#projects/" + linked.id);
      const projectData = await (await projectResponse).json();
      const task = projectData.tasks.find((t) => !t.linkedOnly);
      if (task) {
        const taskResponse = live.waitForResponse(
          root + "/tasks/" + encodeURIComponent(task.id),
          { timeout: 90000 },
        );
        await live.goto(
          base +
            "/#projects/" +
            linked.id +
            "/tasks/" +
            encodeURIComponent(task.id),
        );
        const taskInfo = await taskResponse;
        assert.equal(taskInfo.status(), 200);
        const detail = await taskInfo.json();
        const panel = live.getByRole("dialog");
        await panel.getByText("New agent").waitFor();
        assert.equal(
          await panel.locator("h2").first().textContent(),
          task.title,
        );
        assert(!("description" in detail.task));
        const tracker = linked.tasks.tracker === "github" ? "GitHub" : "Asana";
        await panel.getByRole("link", { name: "Open " + tracker }).waitFor();
        const catalog = live.waitForResponse(
          (r) =>
            r.url().startsWith(base + "/api/models?") &&
            r.url().includes("provider=codex"),
        );
        await panel.getByText("New agent").click();
        // The prompt names an issue by its address.
        const named = task.id.replace("#", "/issues/");
        assert((await panel.locator("pre").textContent()).includes(named));
        const modelResponse = await catalog;
        if (modelResponse.ok()) {
          const models = await modelResponse.json();
          if (models.length) {
            const choice =
              models.find((m) => m.thinkingOptionIds.length) ?? models[0];
            await panel
              .getByRole("combobox", { name: "Model", exact: true })
              .selectOption(choice.id);
            const effort = panel.getByRole("combobox", {
              name: "Reasoning",
              exact: true,
            });
            assert.deepEqual(
              await effort
                .locator("option")
                .evaluateAll((options) => options.slice(1).map((o) => o.value)),
              choice.thinkingOptionIds,
            );
            console.log("Live model and reasoning choices matched via GET");
          } else console.log("No live models available");
        } else console.log("Live model lookup unavailable");
        await panel.getByText("Cancel").click();
        await live.keyboard.press("Escape");
        await live.locator(".project-tabs").getByText("Attention").click();
        const board = live.locator(".board");
        assert.equal(
          await board.locator("footer button:not(.agent-link)").count(),
          0,
        );
        const firstCard = board.getByRole("button").first();
        if (await firstCard.count()) {
          await firstCard.click();
          await panel.waitFor();
          await live.keyboard.press("Escape");
          console.log("Live project card opened its panel via GET only");
        }
        console.log(
          "Live linked project, task link and launch preview verified via GET only",
        );
      } else console.log("No linked tasks available");
      await live.goto(base);
    } else console.log("No live linked project");
    if (!initialData.agents.length) {
      await live.getByRole("button", { name: "Settings", exact: true }).click();
      await live
        .getByRole("heading", { name: /^Projects/, level: 2 })
        .waitFor();
      assert.equal(
        await live.getByRole("checkbox").count(),
        initialData.sources.length,
      );
      console.log("Settings checked. No visible agents to trace.");
    }
  }
  assert.deepEqual(failures, []);
} catch (error) {
  await showFailure(browser, "demo");
  throw error;
} finally {
  await browser.close();
  await app?.close();
}
