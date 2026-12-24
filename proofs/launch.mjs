import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./app.mjs";

// A form must never start work in a tool that the user did not choose.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const id = "11111111-1111-4111-8111-111111111111";
const source = {
  id: "/work/app",
  name: "App",
  enabled: true,
  canStart: true,
  repository: "example/app",
  workspaceCount: 1,
  workspaces: [{ id: "/work/app", name: "Base" }],
};
const project = {
  id,
  name: "Backlog",
  repository: "example/app",
  sourceId: source.id,
  workspaceId: source.id,
  workspaceName: "Base",
  tasks: { tracker: "asana", kind: "project", id: "7" },
};
const task = { id: "42", title: "Sample task", url: "" };
const pull = {
  number: 7,
  title: "Sample change",
  url: "https://github.com/example/app/pull/7",
  branch: "topic",
  baseRefName: "main",
  headRefOid: "a".repeat(40),
  isCrossRepository: false,
  taskId: "42",
  ci: "failed",
  review: "pending",
};
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  let orchestrators = ["paseo", "orca"];
  const sent = [];
  let searches = 0;
  let prs = [];
  let offer;
  let commenter;
  const launches = [];
  await page.clock.install();
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() === "POST") {
      const { orchestrator, tasks } = request.postDataJSON();
      sent.push([url.pathname, orchestrator, ...(tasks ? [tasks] : [])]);
      if (url.pathname === "/api/launch") launches.push(request.postDataJSON());
      if (launches.at(-1)?.worktreeId) {
        offer = { reason: "An agent is working there." };
        return route.fulfill({
          status: 409,
          json: { error: "Nothing was started. An agent is working there." },
        });
      }
      return route.fulfill({ status: 409, json: { error: "Proof" } });
    }
    if (url.pathname === "/api/models") return route.fulfill({ json: [] });
    if (url.pathname === "/api/accounts")
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (url.pathname === "/api/asana-projects") {
      searches++;
      return route.fulfill({
        json: {
          projects: [{ id: "8", name: "Roadmap", asanaKind: "project" }],
        },
      });
    }
    if (url.pathname.endsWith("/worktree"))
      return offer
        ? route.fulfill({ json: offer })
        : route.fulfill({ status: 502, json: { error: "Proof" } });
    if (url.pathname.endsWith("/commenter"))
      return commenter
        ? route.fulfill({ json: commenter })
        : route.fulfill({ status: 502, json: { error: "Proof" } });
    if (url.pathname.includes("/tasks/"))
      return route.fulfill({ json: { task, prs } });
    return route.fulfill({
      json: {
        agents: [],
        prs: [],
        issues: [],
        tasks: [task],
        projects: [project],
        sources: [{ ...source, orchestrators }],
        errors: orchestrators.includes("orca") ? {} : { orca: "Check Orca." },
        csrf: "proof",
      },
    });
  });
  const dialog = page.getByRole("dialog");
  const tool = dialog.getByLabel("Orchestrator");
  const button = (name) => dialog.getByRole("button", { name, exact: true });

  async function eventually(check) {
    const end = Date.now() + 6000;
    while (!check()) {
      assert.ok(Date.now() < end);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async function losesOrca(submit, name) {
    await tool.selectOption("orca");
    // The form first reads the accounts. A trial click waits for the button.
    await button(submit).click({ trial: true });
    orchestrators = ["paseo"];
    await page.clock.runFor(16000);
    await dialog.getByText("Orca is not available for this project").waitFor();
    assert.equal(await tool.inputValue(), "orca");
    assert.ok(await button(submit).isDisabled());
    await page.screenshot({ path: output + "/" + name + ".png" });
    orchestrators = ["paseo", "orca"];
    await page.clock.runFor(16000);
    await dialog
      .getByText("Orca is not available for this project")
      .waitFor({ state: "detached" });
    await button(submit).click();
  }

  await page.goto(base + "/#projects/" + id + "/tasks/42");
  await button("New agent").click();
  await losesOrca("Launch agent", "launch-tool-missing");
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  assert.deepEqual(sent, [["/api/launch", "orca"]]);

  await page.goto(base + "/#projects");
  await page.reload();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByText("Roadmap").click();
  await dialog.getByLabel("Workspace name").fill("Sample");
  await losesOrca("Create project", "project-tool-missing");
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  const roadmap = { tracker: "asana", kind: "project", id: "8" };
  assert.deepEqual(sent.at(-1), ["/api/projects", "orca", roadmap]);

  searches = 0;
  await page.reload();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog.getByText("Issues of example/app").waitFor();
  await button("Create project").click();
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  assert.deepEqual(sent.at(-1), [
    "/api/projects",
    "paseo",
    { tracker: "github" },
  ]);
  assert.equal(searches, 0);
  // A worktree that is taken after the offer starts nothing, and the form says why.
  prs = [pull];
  await page.goto(base + "/#projects/" + id + "/tasks/42");
  await page.reload();
  await button("New agent").click();
  const worktree = dialog.getByRole("combobox", {
    name: "Worktree",
    exact: true,
  });
  const number = dialog.getByLabel(/^Pull request/);
  await dialog.getByLabel("Profile").selectOption("reviewer");
  assert.equal(await worktree.count(), 0);
  await number.selectOption("7");
  await dialog
    .getByText("Ducky could not check the worktree of this pull request.")
    .waitFor();
  assert.equal(await worktree.inputValue(), "new");
  offer = { id: "/work/topic" };
  await number.selectOption("");
  await number.selectOption("7");
  await dialog.getByText("Until this agent finishes").waitFor();
  assert.equal(await worktree.inputValue(), "shared");
  await dialog.getByText("Worktree of this pull request").first().waitFor();
  await button("Launch agent").click();
  await dialog.getByText("Nothing was started.").waitFor();
  await dialog
    .getByText("An agent is working there.", { exact: true })
    .waitFor();
  assert.equal(launches.at(-1).worktreeId, "/work/topic");
  assert.equal(await worktree.inputValue(), "new");
  await page.screenshot({ path: output + "/launch-worktree-taken.png" });
  await button("Launch agent").click();
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  assert.equal(launches.at(-1).worktreeId, undefined);
  assert.equal(launches.at(-1).requestId, launches.at(-2).requestId);
  assert.doesNotMatch(launches.at(-1).prompt, /shared/);
  // Comments wait for the account that posts them, and follow a change of it.
  const posting = dialog.getByLabel("Post comments on the PR");
  assert(!(await posting.isChecked()));
  assert.equal(launches.at(-1).comments, undefined);
  await posting.check();
  await dialog.getByText("Ducky could not read your GitHub account.").waitFor();
  assert(await button("Launch agent").isDisabled());
  await page.screenshot({ path: output + "/launch-commenter-unread.png" });
  commenter = { account: "sample-owner", audience: "private" };
  await button("Retry").click();
  await dialog.getByText("sample-owner will post the comments").waitFor();
  await dialog.getByText("Only people with access").waitFor();
  const changed = { account: "sample-other", audience: "internal" };
  const shown = commenter;
  commenter = changed;
  await button("Launch agent").click();
  await dialog.getByText("sample-other will post the comments").waitFor();
  await dialog.getByText("Everyone in the enterprise").waitFor();
  assert.deepEqual(launches.at(-1).comments, shown);
  assert.match(launches.at(-1).prompt, /prints sample-owner,/);
  await button("Launch agent").click();
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  await eventually(() => launches.at(-1).comments.account === "sample-other");
  assert.deepEqual(launches.at(-1).comments, changed);
  assert.match(launches.at(-1).prompt, /prints sample-other,/);
  await button("Launch agent").click({ trial: true });
  await posting.uncheck();
  await button("Launch agent").click();
  await eventually(() => !launches.at(-1).comments);
  assert.doesNotMatch(launches.at(-1).prompt, /You may publish/);
  console.log(
    "comments need a known account, and show who posts after a change",
  );
  console.log(
    "a refused shared launch keeps the form and offers a new worktree",
  );
  console.log("forms keep the chosen tool while it does not answer");
} catch (error) {
  await showFailure(browser, "launch");
  throw error;
} finally {
  await browser.close();
  await close();
}
