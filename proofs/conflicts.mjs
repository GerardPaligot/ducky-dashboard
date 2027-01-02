import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { bot, mate, openDetails, readPrompt } from "./lib/bots.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { later, nowOf, openLine, openTask } from "./lib/page.mjs";
import { answerPrompts } from "./lib/prompts.mjs";
import { toolList } from "./lib/tools.mjs";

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
  await answerPrompts(page);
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
    // The line of the task that names each conflict, once it is open.
    pulls: () => openLine(dialog, "Pull requests"),
    fix: (area) =>
      area.getByRole("button", { name: "Fix conflicts", exact: true }),
    // The agents that exist and the bots that start a new one, in one choice.
    who: dialog.getByRole("group", { name: "Who fixes the conflicts?" }),
    author: dialog.getByRole("radio", { name: /Wrote this pull request$/ }),
    // The names on the cards of the whole form, in their order.
    names: () => dialog.locator(".mate:has(input) b").allInnerTexts(),
    worktree: dialog.getByRole("combobox", { name: "Worktree", exact: true }),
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
  const { page, dialog, map, button, who, author, names, worktree, views } = ui;
  const { pulls, fix } = ui;
  await page.goto(base + "/?demo");
  await page.evaluate(() => document.fonts.ready);
  await page.goto(base + "/?demo#projects/notes/tasks");
  const task = "Resolve edits made offline";
  const badge = map
    .locator(".project-task")
    .filter({ hasText: task })
    .locator(".task-state");
  assert.equal(await badge.innerText(), "Blocked by 1 task · Conflicts");
  await views("tasks", map);

  // From the task to the form, and back without sending anything.
  await openTask(page, task);
  const line = await pulls();
  await line.getByText("notes #15 conflicts with main").waitFor();
  await views("details");
  await fix(line).click();
  await dialog
    .getByText("notes · #15 · Fix conflicts · Conflicts with main")
    .waitFor();
  // The agent that wrote the pull request is chosen already.
  await dialog
    .getByRole("radio", {
      name: "Claude #13 · Write the code Paseo · sync-offline Wrote this pull request",
      checked: true,
    })
    .waitFor();
  // The other agents of the project have no card. Without a bot, one can be created.
  assert.deepEqual(await names(), ["Claude"]);
  await button("Create a bot").waitFor();
  await views("form-author");
  // It keeps its worktree, so there is nothing to choose.
  await openDetails(dialog);
  await dialog.getByText("with its current model").waitFor();
  assert.equal(await worktree.count(), 0);
  // The prompt can be read before anything is sent.
  assert.match(
    await readPrompt(dialog),
    /merge the latest `origin\/main`[\s\S]*only to `sync-offline`[\s\S]*Never rebase, force push/,
  );
  // A bot starts a new agent instead.
  await button("Create a bot").click();
  await button("Create bot").click();
  await dialog.getByText("Until this agent finishes").waitFor();
  assert(await mate(who, "Executor").isChecked());
  assert.equal(await author.isChecked(), false);
  assert.deepEqual(await names(), ["Claude", "Executor"]);
  assert.equal(await worktree.inputValue(), "shared");
  await button("Start Executor").click({ trial: true });
  await author.check();
  assert.equal(await mate(who, "Executor").isChecked(), false);
  assert.deepEqual(await names(), ["Claude", "Executor"]);
  assert.equal(await dialog.getByText("Until this agent").count(), 0);
  await button("Send to agent").click({ trial: true });
  await button("Cancel").click();
  await dialog.getByRole("heading", { name: task }).waitFor();

  // The task panel of a project returns to itself too.
  await page.goto(
    base + "/?demo#projects/notes/tasks/tasks/example%2Fnotes%2313",
  );
  // The card has the same button, which also chooses the author.
  await fix(nowOf(dialog)).click();
  await dialog
    .getByRole("radio", { name: /Wrote this pull request$/, checked: true })
    .waitFor();
  await button("Cancel").click();
  await fix(await pulls()).click();
  await button("Cancel").click();
  await dialog.getByRole("heading", { name: task }).waitFor();
  // The line that was open still is.
  await line.getByText("#15 conflicts with main").waitFor();
  await views("panel");
  await fix(line).click();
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
  await page.goto(base + "/?demo#projects/browser/tasks");
  const row = map
    .locator(".project-task")
    .filter({ hasText: "Add shortcuts to the downloads screen" });
  await row.getByText("Conflicts", { exact: true }).waitFor();
  await map.getByRole("button", { name: /^Board/ }).click();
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
  // The project has two bots for it, and the form chooses the first one.
  assert.deepEqual(await names(), ["Implementer", "Second opinion"]);
  await views("form-new");
  await openDetails(dialog);
  assert.equal(await worktree.inputValue(), "new");
  assert.match(await readPrompt(dialog), /latest `origin\/tabs\/model`/);
  await button("Start Implementer").click();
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
  const writer = {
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
  const instructions = "Keep both entries of the changelog.";
  const fixerBot = bot("/work/app", "Fixer", {
    kind: "implementer",
    instructions,
  });
  const builder = bot("/work/app", "Builder", { kind: "optimizer" });
  const reviewer = bot("/work/app", "Reviewer", { kind: "reviewer" });
  let bots = [builder, fixerBot, reviewer];
  const project = withServices({
    id,
    name: "Backlog",
    repository: "example/app",
    sourceId: "/work/app",
    workspaceId: "/work/app",
    workspaceName: "Base",
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  // A project that is used for some time: 30 more agents ended, some on the same task.
  const agents = [
    writer,
    ...Array.from({ length: 30 }, (_, n) => ({
      ...writer,
      id: "old-" + n,
      title: "Older work " + n,
      status: "done",
      branch: "old-" + n,
      workspace: { id: "/work/old-" + n, name: "Old " + n },
    })),
  ];
  const assignments = agents.map((a, n) => ({
    requestId: crypto.randomUUID(),
    projectId: id,
    orchestrator: "paseo",
    provider: "codex",
    profile: bots[n % 3].kind === "reviewer" ? "reviewer" : "auto",
    botId: bots[n % 3].id,
    taskId: n % 5 ? "4" + n : "42",
    status: "started",
    createdAt: new Date().toISOString(),
    agentId: a.id,
    workspaceId: a.workspace.id,
  }));
  let fixes = [{ url: prs[0].url, state: "remain", agentId: "author" }];
  let hold;
  let written = { id: "author" };
  const launches = [];
  // What the form asks about the setup of a bot.
  const setups = [];
  const ui = await open(async (route, url) => {
    if (["/api/page/accounts", "/api/page/models"].includes(url.pathname))
      setups.push(url.pathname);
    if (url.pathname === "/api/page/launch") {
      launches.push(route.request().postDataJSON());
      prs[0] = pull(7, { headRefOid: "b".repeat(40) });
      return route.fulfill({
        status: 409,
        json: { error: "Nothing was started. The pull request changed." },
      });
    }
    if (url.pathname === "/api/page/author") {
      await hold;
      return written
        ? route.fulfill({ json: written })
        : route.fulfill({ status: 502, json: { error: "Proof" } });
    }
    if (url.pathname === "/api/page/worktree")
      return route.fulfill({ json: { id: "/work/topic" } });
    if (url.pathname === "/api/page/tools")
      return route.fulfill({ json: toolList });
    if (url.pathname === "/api/page/models") return route.fulfill({ json: [] });
    if (url.pathname === "/api/page/accounts")
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (!["/api/page/overview", "/api/page/project"].includes(url.pathname))
      return route.fulfill({ status: 404, json: { error: "Proof" } });
    return route.fulfill({
      json: {
        agents,
        assignments,
        bots,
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
        projects: [project],
        sources: [
          {
            id: "/work/app",
            name: "App",
            repository: "example/app",
            workspaceCount: 1,
            workspaces: [{ id: "/work/app", name: "Base" }],
            orchestrators: ["paseo"],
          },
        ],
        errors: {},
      },
    });
  });
  const { page, dialog, map, button, who, author, names, worktree, views } = ui;
  const { pulls, fix } = ui;
  const fixer = mate(who, "Fixer");
  await page.goto(base + "/#projects/" + id);
  await map.getByRole("button", { name: /^Board/ }).click();
  await map
    .getByRole("button")
    .filter({ hasText: "Conflicts remain" })
    .filter({ hasText: "Sample task" })
    .click();
  const line = await pulls();
  await line
    .getByText("The last fix ended and the conflicts remain.")
    .waitFor();
  // The branch of a fork has a reason instead of the button.
  await line.getByText("#8 conflicts with main").waitFor();
  await dialog.getByText("The branch is in a fork").waitFor();
  assert.equal(await fix(line).count(), 1);
  await views("remain");

  // Nothing can be sent before Ducky knows who wrote the pull request.
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await fix(line).click();
  await dialog.getByText("Checking which agent wrote").waitFor();
  assert(await button("Start Fixer").isDisabled());
  await dialog.getByText("Looking for its author…").waitFor();
  assert(await fixer.isDisabled());
  release();
  await dialog
    .getByRole("radio", { name: /The author .*Wrote this/, checked: true })
    .waitFor();
  assert.equal(launches.length, 0);
  // Two teammates, although 31 agents can continue and three bots started them.
  assert.deepEqual(await names(), ["Builder", "Fixer"]);
  await views("form-many");
  // The author keeps its setup, so nothing asked for the one of the bot.
  assert.deepEqual(setups, []);

  // The owner can choose a bot, which starts a new agent with its instructions.
  await fixer.check();
  assert.deepEqual(await names(), ["Builder", "Fixer"]);
  await dialog.getByText("Until this agent finishes").waitFor();
  await openDetails(dialog);
  assert.equal(await worktree.inputValue(), "shared");
  const fresh = await readPrompt(dialog);
  assert.match(fresh, /Work in this worktree/);
  assert(fresh.includes(instructions));
  // The author continues as itself, so it gets the work and nothing of the bot.
  await author.check();
  const shown = await readPrompt(dialog);
  assert(!shown.includes(instructions));
  await button("Send to Builder").click();
  await dialog
    .locator(".click-note")
    .getByText("Nothing was started.")
    .waitFor();
  assert.equal(launches[0].existingAgentId, "author");
  assert.equal(launches[0].profile, "conflict-fixer");
  assert.equal(launches[0].revision, revision);
  assert.equal(launches[0].worktreeId, undefined);
  assert.equal(launches[0].bot, undefined);
  assert.equal(launches[0].prompt, shown);
  // The form opens again for the new revision, with the same choice.
  await tryAgain(dialog);
  await noteIn(dialog).getByText("Nothing was started.").waitFor();
  assert(await author.isChecked());
  await views("changed");
  const again = page.waitForResponse("**/api/page/launch");
  await button("Send to Builder").click();
  await again;
  assert.equal(launches[1].revision, "b".repeat(40));
  await dialog.getByRole("button", { name: "Close: Change 7" }).click();
  await dialog.getByRole("heading", { name: "Sample task" }).waitFor();

  written = undefined;
  await fix(line).click();
  await dialog.getByText("Ducky could not check it.").waitFor();
  // Without its author, the form has only the bot.
  assert.deepEqual(await names(), ["Fixer"]);
  assert(await fixer.isChecked());
  await views("form-unchecked");
  // The form looks for the worktree only after this check.
  await dialog.getByText("Until this agent finishes").waitFor();
  await openDetails(dialog);
  assert.equal(await worktree.inputValue(), "shared");
  await button("Cancel").click();

  // The author works, and two bots can do it. The first one is selected.
  written = { reason: "It is working." };
  bots = [...bots, bot("/work/app", "Untangler", { kind: "implementer" })];
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await openTask(page, "Sample task");
  await pulls();
  await fix(line).click();
  await dialog.getByText("It is working.").waitFor();
  assert.deepEqual(await names(), ["Fixer", "Untangler"]);
  assert(await fixer.isChecked());
  await button("Start Fixer").click({ trial: true });
  await button("Cancel").click();

  // It can work again, and stays first and selected before them.
  written = { id: "author" };
  await fix(line).click();
  await author.waitFor();
  assert(await author.isChecked());
  assert.deepEqual(await names(), ["Builder", "Fixer", "Untangler"]);

  // A bot that changes does not stop the author. Its alert comes with the bot.
  const alert = dialog.getByRole("alert");
  const refresh = () => page.clock.runFor(16000);
  bots = bots.map((b) =>
    b.id === fixerBot.id ? { ...b, name: "Solver", instructions: "New." } : b,
  );
  await refresh();
  await mate(who, "Solver").waitFor();
  assert.equal(await alert.count(), 0);
  await button("Send to Builder").click({ trial: true });
  // The author starts to work while the form is open.
  writer.status = "running";
  await refresh();
  await dialog.getByText("It is working.").waitFor();
  assert.deepEqual(await names(), ["Solver", "Untangler"]);
  assert(await mate(who, "Solver").isChecked());
  await alert.getByText("This bot changed.").waitFor();
  assert(await button("Start Solver").isDisabled());
  await button("Use it as it is now").click();
  await button("Start Solver").click({ trial: true });
  await views("form-busy");

  // The same for a bot that is deleted.
  writer.status = "idle";
  await refresh();
  await author.waitFor();
  assert(await author.isChecked());
  bots = bots.filter((b) => b.id !== fixerBot.id);
  await refresh();
  await dialog.locator(".mate:has(input:disabled)").waitFor();
  assert.equal(await alert.count(), 0);
  await button("Send to Builder").click({ trial: true });
  writer.status = "running";
  await refresh();
  await alert.getByText("This bot was deleted.").waitFor();
  assert(await button("Start Solver").isDisabled());
  await mate(who, "Untangler").check();
  assert.equal(await alert.count(), 0);
  await button("Start Untangler").click({ trial: true });
  writer.status = "idle";
  await refresh();
  // The owner chose this bot, so the author does not replace it.
  await author.waitFor();
  assert(await mate(who, "Untangler").isChecked());
  await button("Cancel").click();

  fixes = [{ url: prs[0].url, state: "fixing", agentId: "author" }];
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await map.getByText("Conflicts remain").waitFor({ state: "hidden" });
  await openTask(page, "Sample task");
  // The card says what goes on, and the line has both.
  await nowOf(dialog).getByText("Fixing conflicts", { exact: true }).waitFor();
  await dialog.getByText("2 open · Fixing conflicts · Conflicts").waitFor();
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
