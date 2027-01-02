import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { bot, openDetails } from "./lib/bots.mjs";
import { proveDemo } from "./lib/demo.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { openLine, openMore, openTask } from "./lib/page.mjs";
import { answerPrompts } from "./lib/prompts.mjs";
import { toolList } from "./lib/tools.mjs";

// Issues as tasks with a live server's answers: links, failures and launches.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const source = (name) => ({
  id: "/work/" + name,
  name,
  repository: "Example/" + name,
  orchestrators: ["paseo"],
  workspaceCount: 1,
  workspaces: [{ id: "/work/" + name, name: "Base" }],
});
const project = (name, number) =>
  withServices({
    id: String(number).repeat(8) + "-1111-4111-8111-111111111111",
    name,
    repository: "Example/" + name,
    sourceId: "/work/" + name,
    workspaceId: "/work/" + name,
    workspaceName: "Base",
    tasks: { tracker: "github" },
  });
const issue = (repository, more) => ({
  id: repository + "#12",
  title: "Task of " + repository,
  url: "https://github.com/" + repository + "/issues/12",
  project: repository.split("/")[1],
  ...more,
});
const pull = (repository) => ({
  number: 12,
  title: "Change of " + repository,
  url: "https://github.com/" + repository + "/pull/12",
  branch: "topic",
  headRefOid: "a".repeat(40),
  baseRefName: "main",
  isCrossRepository: false,
  taskIds: [],
  ci: "passed",
  review: "pending",
});
const agent = (name) => ({
  id: name,
  title: "Agent of " + name,
  orchestrator: "paseo",
  provider: "codex",
  status: "idle",
  canStop: false,
  canOpen: false,
  updatedAt: new Date().toISOString(),
  prNumber: 12,
  prRepository: "example/" + name,
});
const app = project("app", 1);
const notes = project("notes", 2);
const mine = issue("example/notes");
const theirs = issue("example/notes", {
  id: "example/notes#13",
  title: "Request of a reader",
  url: "https://github.com/example/notes/issues/13",
  author: "sample-reader",
});
const snapshot = {
  agents: [],
  bots: [bot("/work/notes", "Builder")],
  prs: [pull("example/app"), pull("example/notes")],
  tasks: [
    issue("example/app"),
    mine,
    issue("example/elsewhere", { linkedOnly: true, author: "sample-reader" }),
  ],
  projects: [app, notes],
  sources: [source("app"), source("notes")],
  errors: {},
};
const scoped = (tasks, errors = {}) => ({
  ...snapshot,
  projects: [notes],
  tasks,
  prs: [pull("example/notes")],
  errors,
});
let detail = scoped([mine, theirs]);
try {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 1000 },
  });
  page.setDefaultTimeout(6000);
  await answerPrompts(page);
  const sent = [];
  const opened = [];
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() === "POST") {
      sent.push([url.pathname, request.postDataJSON()]);
      return route.fulfill({ status: 409, json: { error: "Proof." } });
    }
    if (url.pathname === "/api/page/tools")
      return route.fulfill({ json: toolList });
    if (url.pathname === "/api/page/models") return route.fulfill({ json: [] });
    if (url.pathname === "/api/page/changes")
      return route.fulfill({
        json: {
          base: "origin/main",
          files: [{ path: "a.md", status: "added" }],
          hidden: 0,
        },
      });
    if (url.pathname === "/api/page/accounts")
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (url.pathname === "/api/page/task") {
      opened.push(url.searchParams.get("task"));
      return route.fulfill({
        json: { task: mine, prs: [{ ...pull("example/notes") }] },
      });
    }
    return route.fulfill({
      json: url.pathname === "/api/page/overview" ? snapshot : detail,
    });
  });
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const href = (scope, name) =>
    scope.getByRole("link", { name }).getAttribute("href");

  await page.goto(base + "/#projects/" + notes.id + "/tasks");
  await main.getByText("Request of a reader").waitFor();
  const list = "https://github.com/Example/notes/issues";
  assert.equal(await href(main, "GitHub Issues"), list);
  assert.equal(await href(main, "New issue"), list + "/new");
  assert.equal(await main.getByText(/Asana/).count(), 0);
  await page.screenshot({ path: output + "/issues-project.png" });

  await page.goto(
    base + "/#projects/" + notes.id + "/tasks/example%2Fnotes%2312",
  );
  await dialog.getByRole("heading", { name: mine.title }).waitFor();
  assert.equal(await href(dialog, "Open GitHub"), mine.url);
  // Ducky could not count the comments, which is not the same as none.
  const pulls = await openLine(dialog, "Pull requests");
  await pulls.getByText("Comments not read", { exact: true }).waitFor();
  assert.deepEqual([...new Set(opened)], ["example/notes#12"]);
  await openMore(dialog);
  await button("New agent").click();
  await button("Start Builder").click();
  await noteIn(dialog).getByText(/Proof/).waitFor();
  const [, launch] = sent.at(-1);
  assert.equal(launch.taskId, "example/notes#12");
  assert.match(launch.prompt, /example\/notes\/issues\/12 with gh/);
  await page.keyboard.press("Escape");

  // Two tasks and two pull requests have the number 12.
  await button("Pull requests").click();
  for (const name of ["app", "notes"])
    await main
      .locator(".pull")
      .filter({ hasText: name + " #12" })
      .waitFor();
  await main.getByText("Change of example/notes").click();

  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await dialog.getByText("Comments not read", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await openTask(page, mine.title);
  await button("Start").click();
  await openDetails(dialog);
  await dialog.getByText(/origin\/HEAD of notes/).waitFor();
  await button("Cancel").click();
  await page.keyboard.press("Escape");

  // An issue of a repository that is not linked cannot start here.
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox").fill("elsewhere");
  await dialog.getByText("Task of example/elsewhere").click();
  await dialog.getByText("Link this repository as a project first.").waitFor();
  await dialog.getByText(/Opened by sample-reader/).waitFor();
  await openMore(dialog);
  const start = dialog.getByRole("button", { name: /^(Start|New agent)$/ });
  assert.equal(await start.count(), 0);
  await page.screenshot({ path: output + "/issues-unlinked.png" });
  await page.keyboard.press("Escape");

  detail = scoped([], { githubTasks: "Turn on Issues for Example/notes." });
  await page.goto(base + "/#projects/" + notes.id + "/tasks");
  await page.reload();
  await main.getByText("GitHub Issues · Turn on Issues").waitFor();
  await main.getByText("Could not load GitHub tasks.").waitFor();
  await page.screenshot({ path: output + "/issues-failed.png" });

  // The pull request of the second agent has no CI.
  snapshot.agents = [agent("app"), agent("notes")];
  delete snapshot.prs[1].ci;
  await page.goto(base);
  for (const [name, results] of [
    ["app", 1],
    ["notes", 0],
  ]) {
    await main.getByRole("button", { name: "Agent of " + name }).click();
    await dialog.getByText("Compared with origin/main").waitFor();
    await dialog.getByText("Change of example/" + name).waitFor();
    assert.equal(await dialog.getByText("CI on #12").count(), results);
    assert.equal(await dialog.getByText("No linked pull request").count(), 0);
    await page.screenshot({ path: output + "/changes-" + name + ".png" });
    await page.keyboard.press("Escape");
  }

  // The server refuses to hide that a pull request is quiet.
  Object.assign(snapshot.prs[1], {
    mine: true,
    updatedAt: new Date(Date.now() - 9 * 86400000).toISOString(),
  });
  await page.reload();
  await button("Pull requests").click();
  await main.getByText("Change of example/notes").click();
  await dialog.getByText("No activity for 9 days").waitFor();
  await dialog.getByRole("button", { name: /^Hide/ }).click();
  await dialog.getByRole("alert").getByText("Proof.").waitFor();
  assert.deepEqual(sent.at(-1), [
    "/api/page/hide-quiet",
    { url: snapshot.prs[1].url, updatedAt: snapshot.prs[1].updatedAt },
  ]);
  await page.keyboard.press("Escape");

  // Every reason at once stays readable, in the list, on a card and in the panel.
  Object.assign(snapshot.prs[1], {
    ci: "failed",
    conflicts: true,
    review: "changes",
    reviewRequestedFromMe: true,
  });
  detail = { ...scoped([]), prs: [snapshot.prs[1]] };
  const every =
    "CI failed · Has conflicts · Changes requested · Review requested · No activity for 9 days";
  await page.reload();
  for (const [name, width, height] of [
    ["desktop", 1500, 1000],
    ["mobile", 390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(base + "/#projects/" + notes.id);
    for (const [title, rows] of [
      ["Overview", ".attention"],
      ["Board", ".board"],
    ]) {
      await main.getByRole("button", { name: new RegExp("^" + title) }).click();
      const text = main.locator(rows).getByText(every);
      await text.waitFor();
      for (const area of [main, text])
        assert(await area.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await page.screenshot({
        path: `${output}/reasons-${title.toLowerCase()}-${name}.png`,
      });
    }
    await main.getByText(every).click();
    await dialog.getByText("Review requested").waitFor();
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.screenshot({ path: `${output}/reasons-panel-${name}.png` });
    await page.keyboard.press("Escape");
  }
  console.log("issues link, launch and fail like any other task");
} catch (error) {
  await showFailure(browser, "issues");
  throw error;
} finally {
  await browser.close();
  await close();
}

// A project of GitHub Issues in the demo, from its page to a launch.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, rows, taskChoice, mate, addBot, adjust, readPrompt } = demo;
  const { now, newAgent, openLine, openMore } = demo;
  const notes = dialog.getByLabel(/should know\?/);
  await button("Light mode").click();
  await button("Projects").click();
  await map.getByRole("button", { name: /^notes/ }).click();
  await tabs.getByText("Tasks").click();
  await map.getByRole("button", { name: /^All 8/ }).waitFor();
  await rows
    .filter({ hasText: "Resolve edits made offline" })
    .getByText("#15", { exact: true })
    .waitFor();
  await shot("issues-light");
  await button("Dark mode").click();
  await shot("issues-dark");
  await narrow();
  assert(await fits(map));
  await shot("issues-mobile");
  await wide();
  await tabs.getByText("Code").click();
  await map.locator(".pull").getByText("Merge edits made offline").waitFor();
  assert.equal(await map.locator(".pull").count(), 4);
  await tabs.getByText("Tasks").click();
  await map.getByText("Export a note as Markdown").click();
  await dialog.getByText(/Opened by sample-reader/).waitFor();
  await page.keyboard.press("Escape");
  await map.getByText("Resolve edits made offline").click();
  assert.match(
    page.url(),
    /#projects\/notes\/tasks\/tasks\/example%2Fnotes%2313$/,
  );
  await page.reload();
  await dialog
    .getByRole("heading", { name: "Resolve edits made offline" })
    .waitFor();
  assert.equal(await dialog.getByText(/Opened by/).count(), 0);
  await now.getByText("Merge edits made offline").waitFor();
  const linked = await openLine("Linked tasks");
  await linked.getByText("Sync notes between devices").first().waitFor();
  await dialog.getByText("Blocked by 1 task").waitFor();
  // Its pull request has no CI and no review.
  const pulls = await openLine("Pull requests");
  await pulls.getByText("Merge edits made offline").waitFor();
  await pulls.getByText("sync-offline · No review").waitFor();
  await pulls.getByText("1 unresolved comment", { exact: true }).waitFor();
  for (const name of await dialog.locator(".task-line h3").allInnerTexts())
    await openLine(name);
  await openMore();
  assert.equal(await dialog.getByText(/\bCI\b|unknown/).count(), 0);
  await shot("issue-panel-dark");
  await newAgent.click();
  await dialog.getByText("notes · example/notes#13", { exact: true }).waitFor();
  assert.equal(await taskChoice.count(), 0);
  // This project has no bot yet, and the form keeps what I wrote.
  await notes.fill("Keep both versions");
  await shot("no-bot-dark");
  await addBot();
  assert(await mate("Executor").isChecked());
  assert.equal(await notes.inputValue(), "Keep both versions");
  await adjust();
  await dialog.getByLabel(/^Include parent and subtask IDs/).check();
  assert.match(
    await readPrompt(),
    /Read GitHub issue https:\/\/github\.com\/example\/notes\/issues\/13 with gh\.\n.*`Fixes #13`[\s\S]*Parent task example\/notes#12/,
  );
  await button("Start Executor").click();
  await button("Start Executor").waitFor({ state: "detached" });
  const agents = await openLine("Agents");
  await agents.getByText("#13 · Executor", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
});
