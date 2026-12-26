import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { bot } from "./lib/bots.mjs";
import { later, openTask } from "./lib/page.mjs";

// A task shows its conflicts, and nothing is sent before the prompt is confirmed.
const output = fileURLToPath(new URL("output/conflicts", import.meta.url));
await mkdir(output, { recursive: true });
console.log(output);
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });

// Drives one page, with what both parts below need.
async function open(answer) {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 1000 },
  });
  page.setDefaultTimeout(8000);
  await page.clock.install();
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    return url.pathname.startsWith("/api/")
      ? answer(route, url)
      : route.continue();
  });
  const dialog = page.getByRole("dialog");
  const map = page.getByRole("main");
  const fits = (area) =>
    area.evaluate((el) => el.scrollWidth <= el.clientWidth);
  return {
    page,
    dialog,
    map,
    button: (name) => dialog.getByRole("button", { name, exact: true }),
    nav: (name) =>
      page
        .getByRole("navigation")
        .getByRole("button", { name, exact: true })
        .click(),
    agent: dialog.getByRole("combobox", { name: "Agent", exact: true }),
    worktree: dialog.getByRole("combobox", { name: "Worktree", exact: true }),
    preview: dialog.locator("details pre"),
    // Takes the same view in both themes, wide and on a phone.
    async views(name, area = dialog) {
      for (const theme of ["dark", "light"]) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await page.screenshot({ path: `${output}/${name}-${theme}.png` });
        await page.setViewportSize({ width: 390, height: 844 });
        assert(await fits(area), name);
        await page.screenshot({
          path: `${output}/${name}-mobile-${theme}.png`,
        });
        await page.setViewportSize({ width: 1500, height: 1000 });
      }
    },
  };
}

async function demo() {
  const requests = [];
  const ui = await open((route, url) => {
    requests.push(url.pathname);
    return route.abort();
  });
  const { page, dialog, map, button, nav, agent, worktree, preview, views } =
    ui;
  await page.goto(base + "/?demo");
  await page.evaluate(() => document.fonts.ready);
  await page.goto(base + "/?demo#projects/notes");
  const task = "Resolve edits made offline";
  const badge = map
    .locator(".project-task")
    .filter({ hasText: task })
    .locator(".task-state");
  assert.equal(await badge.innerText(), "Blocked by 1 task · Conflicts");
  await views("tasks", map);

  // From the task to the form, and back without sending anything.
  await openTask(page, task);
  await dialog.getByText("notes #15 conflicts with main").waitFor();
  await views("details");
  await button("Fix conflicts").click();
  await dialog.getByText("This agent wrote the pull request.").waitFor();
  assert.equal(await agent.inputValue(), "demo-offline");
  assert.equal(await worktree.count(), 0);
  // The prompt is open before anything is sent.
  assert(await preview.isVisible());
  assert.match(
    await preview.innerText(),
    /merge the latest `origin\/main`[\s\S]*only to `sync-offline`[\s\S]*Never rebase, force push/,
  );
  await views("form-author");
  await agent.selectOption("");
  await dialog.getByText("Until this agent finishes").waitFor();
  assert.equal(await worktree.inputValue(), "shared");
  await button("Launch agent").waitFor();
  await agent.selectOption("demo-offline");
  await button("Cancel").click();
  await dialog.getByRole("heading", { name: task }).waitFor();

  // The task panel of a project returns to itself too.
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2313");
  await button("Fix conflicts").click();
  await button("Cancel").click();
  await dialog.getByRole("heading", { name: task }).waitFor();
  await views("panel");
  await button("Fix conflicts").click();
  await button("Send to agent").click();
  await dialog.getByText("Fixing conflicts", { exact: true }).last().waitFor();
  assert.equal(await button("Fix conflicts").count(), 0);
  await views("fixing");
  await later(dialog.getByText(/Fixing conflicts/).first(), {
    state: "hidden",
    within: 8000,
  });
  assert.equal(await dialog.getByText(/conflicts with/).count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await badge.innerText(), "Blocked by 1 task");

  // One that builds on another pull request, and whose author is not known.
  await page.goto(base + "/?demo#projects/browser");
  const row = map
    .locator(".project-task")
    .filter({ hasText: "Add shortcuts to the downloads screen" });
  await row.getByText("Conflicts", { exact: true }).waitFor();
  await map
    .locator(".project-tabs")
    .getByRole("button", { name: /^Attention/ })
    .click();
  const lane = page.locator(".board > div").filter({
    has: page.getByRole("heading", { name: /^Open tasks/ }),
  });
  await lane
    .getByRole("button")
    .filter({ hasText: "Add shortcuts to the downloads screen" })
    .getByText("Conflicts", { exact: true })
    .waitFor();
  await views("board", map);
  await page.locator(".board").getByText("Save a preview of each tab").click();
  await dialog.getByText("#8423 conflicts with tabs/model").waitFor();
  await button("Fix conflicts").click();
  await dialog.getByText("Ducky does not know which agent wrote it.").waitFor();
  assert.equal(await agent.inputValue(), "");
  assert.equal(await worktree.inputValue(), "new");
  assert.match(await preview.innerText(), /latest `origin\/tabs\/model`/);
  // The project has no bot for it, so the form offers to create one.
  await views("form-new");
  assert(await button("Launch agent").isDisabled());
  await button("Create a bot").click();
  await views("form-bot");
  await button("Create bot").click();
  await button("Launch agent").click();
  await page.getByText("Demo · Agent launched").waitFor();
  await lane.getByText("Fixing conflicts", { exact: true }).waitFor();
  await views("board-fixing", map);
  assert.deepEqual(requests, []);
  await page.close();
}

const id = "11111111-1111-4111-8111-111111111111";
const revision = "a".repeat(40);

async function live() {
  const pull = (number, more) => ({
    number,
    title: "Change " + number,
    url: "https://github.com/example/app/pull/" + number,
    branch: "topic-" + number,
    baseRefName: "main",
    headRefOid: revision,
    isCrossRepository: false,
    taskId: "42",
    review: "pending",
    conflicts: true,
    ...more,
  });
  const prs = [pull(7), pull(8, { isCrossRepository: true })];
  const author = {
    id: "author",
    orchestrator: "paseo",
    canStop: true,
    canOpen: false,
    title: "The author",
    provider: "codex",
    status: "idle",
    updatedAt: new Date().toISOString(),
    branch: "topic-7",
    workspace: { id: "/work/app", name: "Base" },
  };
  const project = {
    id,
    name: "Backlog",
    repository: "example/app",
    sourceId: "/work/app",
    workspaceId: "/work/app",
    workspaceName: "Base",
    tasks: { tracker: "asana", kind: "project", id: "7" },
  };
  let fixes = [{ url: prs[0].url, state: "remain", agentId: "author" }];
  let hold;
  let written = { id: "author" };
  const launches = [];
  const ui = await open(async (route, url) => {
    if (url.pathname === "/api/launch") {
      launches.push(route.request().postDataJSON());
      prs[0] = pull(7, { headRefOid: "b".repeat(40) });
      return route.fulfill({
        status: 409,
        json: { error: "Nothing was started. The pull request changed." },
      });
    }
    if (url.pathname.endsWith("/author")) {
      await hold;
      return written
        ? route.fulfill({ json: written })
        : route.fulfill({ status: 502, json: { error: "Proof" } });
    }
    if (url.pathname.endsWith("/worktree"))
      return route.fulfill({ json: { id: "/work/topic" } });
    if (url.pathname === "/api/models") return route.fulfill({ json: [] });
    if (url.pathname === "/api/accounts")
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (!["/api/snapshot", "/api/projects/" + id].includes(url.pathname))
      return route.fulfill({ status: 404, json: { error: "Proof" } });
    return route.fulfill({
      json: {
        agents: [author],
        bots: [bot("/work/app", "Fixer", { job: "conflict-fixer" })],
        tasks: [
          {
            id: "42",
            title: "Sample task",
            url: "",
            projects: [{ id: "7", name: "Backlog" }],
          },
        ],
        prs,
        fixes,
        issues: [],
        projects: [project],
        sources: [
          {
            id: "/work/app",
            name: "App",
            canStart: true,
            repository: "example/app",
            workspaceCount: 1,
            workspaces: [{ id: "/work/app", name: "Base" }],
            orchestrators: ["paseo"],
          },
        ],
        errors: {},
        csrf: "proof",
      },
    });
  });
  const { page, dialog, map, button, nav, agent, worktree, preview, views } =
    ui;
  await page.goto(base + "/");
  await nav("Attention");
  await map
    .getByRole("button")
    .filter({ hasText: "Conflicts remain" })
    .filter({ hasText: "Sample task" })
    .click();
  await dialog
    .getByText("The last fix ended and the conflicts remain.")
    .waitFor();
  // The branch of a fork has a reason instead of the button.
  await dialog.getByText("#8 conflicts with main").waitFor();
  await dialog.getByText("The branch is in a fork").waitFor();
  assert.equal(await button("Fix conflicts").count(), 1);
  await views("remain");

  // Nothing can be sent before Ducky knows who wrote the pull request.
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await button("Fix conflicts").click();
  await dialog.getByText("Checking which agent wrote").waitFor();
  assert(await button("Launch agent").isDisabled());
  release();
  await dialog.getByText("This agent wrote the pull request.").waitFor();
  assert.equal(launches.length, 0);

  // The owner can choose another agent.
  await agent.selectOption("");
  await dialog.getByText("Until this agent finishes").waitFor();
  assert.equal(await worktree.inputValue(), "shared");
  assert.match(await preview.innerText(), /Work in this worktree/);
  await agent.selectOption("author");
  const shown = await preview.innerText();
  await button("Send to agent").click();
  await dialog.getByText("Nothing was started.").waitFor();
  assert.equal(launches[0].existingAgentId, "author");
  assert.equal(launches[0].profile, "conflict-fixer");
  assert.equal(launches[0].revision, revision);
  assert.equal(launches[0].worktreeId, undefined);
  assert.equal(launches[0].prompt, shown);
  // The new revision needs a new form.
  await dialog.getByText("Refresh Ducky, then open this form again.").waitFor();
  assert(await button("Send to agent").isDisabled());
  await views("changed");
  await button("Cancel").click();
  await dialog.getByRole("heading", { name: "Sample task" }).waitFor();

  written = undefined;
  await button("Fix conflicts").click();
  await dialog.getByText("Ducky could not check it.").waitFor();
  assert.equal(await agent.inputValue(), "");
  // The form looks for the worktree only after this check.
  await dialog.getByText("Until this agent finishes").waitFor();
  assert.equal(await worktree.inputValue(), "shared");
  await button("Cancel").click();

  fixes = [{ url: prs[0].url, state: "fixing", agentId: "author" }];
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await map.getByText("Conflicts remain").waitFor({ state: "hidden" });
  await openTask(page, "Sample task");
  await dialog.getByText("Conflicts · Fixing conflicts").waitFor();
  await page.close();
}

try {
  await demo();
  await live();
  console.log("a task shows its conflicts, their fix and what remains");
} catch (error) {
  await showFailure(browser, "conflicts");
  throw error;
} finally {
  await browser.close();
  await close();
}
