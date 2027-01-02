import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { bot, mate, openDetails, readPrompt } from "./lib/bots.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { openMore } from "./lib/page.mjs";
import { answerPrompts } from "./lib/prompts.mjs";
import { toolList } from "./lib/tools.mjs";

// A form must never start work in a tool that the user did not choose.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const id = "11111111-1111-4111-8111-111111111111";
const source = {
  id: "/work/app",
  name: "App",
  repository: "example/app",
  workspaceCount: 1,
  workspaces: [{ id: "/work/app", name: "Base" }],
};
const project = withServices({
  id,
  name: "Backlog",
  repository: "example/app",
  sourceId: source.id,
  workspaceId: source.id,
  workspaceName: "Base",
  tasks: { tracker: "asana", kind: "project", id: "7" },
});
const bots = [
  bot(source.id, "Builder"),
  bot(source.id, "Checker", { kind: "reviewer" }),
  bot(source.id, "Trimmer", { kind: "simplifier" }),
];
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
  await answerPrompts(page);
  let orchestrators = ["paseo", "orca"];
  const sent = [];
  let searches = 0;
  let prs = [];
  let offer;
  let agents = [];
  let plans;
  const planned = [];
  let commenter;
  const launches = [];
  await page.clock.install();
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/page/change-plan") {
      planned.push(request.postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    if (request.method() === "POST") {
      const { orchestrator, tasks } = request.postDataJSON();
      sent.push([url.pathname, orchestrator, ...(tasks ? [tasks] : [])]);
      if (url.pathname === "/api/page/launch")
        launches.push(request.postDataJSON());
      if (launches.at(-1)?.worktreeId) {
        offer = { reason: "An agent is working there." };
        return route.fulfill({
          status: 409,
          json: { error: "Nothing was started. An agent is working there." },
        });
      }
      return route.fulfill({ status: 409, json: { error: "Proof" } });
    }
    if (url.pathname === "/api/page/tools")
      return route.fulfill({ json: toolList });
    if (url.pathname === "/api/page/models") return route.fulfill({ json: [] });
    if (url.pathname === "/api/page/accounts")
      return route.fulfill({
        json: {
          accounts: [
            { id: "one", name: "One", usable: true },
            // With two, the form cannot choose one by itself.
            ...(url.searchParams.get("provider") === "claude"
              ? [{ id: "two", name: "Two", usable: true }]
              : []),
          ],
        },
      });
    if (url.pathname === "/api/page/folders")
      return route.fulfill({
        json: {
          ...{ id: "/work", name: "~/work" },
          folders: [{ id: source.id, name: "app", git: true, added: true }],
        },
      });
    if (url.pathname === "/api/page/folder")
      return route.fulfill({
        json: {
          ...{ id: source.id, name: source.name, added: true },
          repository: source.repository,
          tools: ["paseo", "orca"].map((id) => ({ id, known: true })),
          workspaces: source.workspaces,
          links: [{ ...project, gone: false }],
        },
      });
    if (url.pathname === "/api/page/task-places")
      return route.fulfill({
        json: {
          places: [{ id: "1", name: "Sample" }],
          ...{ chosen: "1", fixed: true },
        },
      });
    if (url.pathname === "/api/page/task-lists") {
      searches++;
      return route.fulfill({
        json: {
          lists: [{ id: "8", name: "Roadmap", kind: "project" }],
        },
      });
    }
    if (url.pathname === "/api/page/worktree")
      return offer
        ? route.fulfill({ json: offer })
        : route.fulfill({ status: 502, json: { error: "Proof" } });
    if (url.pathname === "/api/page/commenter")
      return commenter
        ? route.fulfill({ json: commenter })
        : route.fulfill({
            status: 502,
            json: { error: "Ducky could not read your GitHub account." },
          });
    if (url.pathname === "/api/page/task")
      return route.fulfill({ json: { task, prs } });
    return route.fulfill({
      json: {
        agents,
        bots,
        plans,
        prs: [],
        tasks: [task],
        projects: [project],
        sources: [{ ...source, orchestrators }],
        errors: orchestrators.includes("orca") ? {} : { orca: "Check Orca." },
      },
    });
  });
  const dialog = page.getByRole("dialog");
  const choose = (name) => mate(dialog, name).check();
  const adjust = () => openDetails(dialog);
  const button = (name) => dialog.getByRole("button", { name, exact: true });

  async function eventually(check) {
    const end = Date.now() + 6000;
    while (!check()) {
      assert.ok(Date.now() < end);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async function losesOrca(submit, name, tool) {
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
  await button("Start").click();
  await choose("Builder");
  await adjust();
  await losesOrca(
    "Start Builder",
    "launch-tool-missing",
    dialog.getByLabel("Orchestrator"),
  );
  await noteIn(dialog).getByText("Proof").waitFor();
  assert.deepEqual(sent, [["/api/page/launch", "orca"]]);

  const addProject = async () => {
    await page.getByRole("button", { name: "Add project" }).click();
    await dialog.getByRole("button", { name: /^app Git repository/ }).click();
  };
  await page.goto(base + "/#projects");
  await page.reload();
  await addProject();
  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByText("Roadmap").click();
  await dialog.getByLabel("Workspace name").fill("Sample");
  await losesOrca(
    "Add",
    "project-tool-missing",
    dialog.getByLabel("Agent tool of the worktree"),
  );
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  const roadmap = { tracker: "asana", kind: "project", id: "8" };
  assert.deepEqual(sent.at(-1), ["/api/page/add-project", "orca", roadmap]);

  await page.reload();
  await addProject();
  // The other project of this owner uses Asana, so the form starts with it.
  await dialog.getByLabel("GitHub Issues").check();
  searches = 0;
  await dialog.getByText("Everyone who can see the repository").waitFor();
  await button("Add").click();
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  assert.deepEqual(sent.at(-1), [
    "/api/page/add-project",
    "paseo",
    { tracker: "github" },
  ]);
  assert.equal(searches, 0);
  // A worktree that is taken after the offer starts nothing, and the form says why.
  prs = [pull];
  await page.goto(base + "/#projects/" + id + "/tasks/42");
  await page.reload();
  const worktree = dialog.getByRole("combobox", {
    name: "Worktree",
    exact: true,
  });
  // Without a pull request there is no worktree to share, and no bot that needs one.
  await openMore(dialog);
  await button("New agent").click();
  await choose("Builder");
  await adjust();
  await dialog.getByLabel("Start later").waitFor();
  assert.equal(await worktree.count(), 0);
  assert.equal(await mate(dialog, "Checker").count(), 0);
  await button("Cancel").click();
  await button("Review PR").click();
  assert(await mate(dialog, "Checker").isChecked());
  await adjust();
  await dialog
    .getByText("Ducky could not check the worktree of this pull request.")
    .waitFor();
  assert.equal(await worktree.inputValue(), "new");
  offer = { id: "/work/topic" };
  await button("Cancel").click();
  await button("Review PR").click();
  await dialog.getByText("Until this agent finishes").waitFor();
  await dialog
    .locator(".launch-details > summary")
    .getByText("Worktree of this pull request")
    .waitFor();
  await adjust();
  assert.equal(await worktree.inputValue(), "shared");
  await button("Start Checker").click();
  await tryAgain(page);
  await dialog
    .locator(".click-note")
    .getByText("Nothing was started.")
    .waitFor();
  await adjust();
  await dialog
    .getByText("An agent is working there.", { exact: true })
    .waitFor();
  assert.equal(launches.at(-1).worktreeId, "/work/topic");
  assert.equal(await worktree.inputValue(), "new");
  await page.screenshot({ path: output + "/launch-worktree-taken.png" });
  await button("Start Checker").click();
  await noteIn(dialog).getByText("Proof").waitFor();
  await tryAgain(page);
  await adjust();
  assert.equal(launches.at(-1).worktreeId, undefined);
  assert.equal(launches.at(-1).requestId, launches.at(-2).requestId);
  assert.doesNotMatch(launches.at(-1).prompt, /shared/);
  // Comments wait for the account that posts them, and follow a change of it.
  const posting = dialog.getByLabel("Post the review on GitHub");
  assert(!(await posting.isChecked()));
  assert.equal(launches.at(-1).comments, undefined);
  await posting.check();
  await dialog.getByText("Ducky could not read your GitHub account.").waitFor();
  assert(await button("Start Checker").isDisabled());
  await page.screenshot({ path: output + "/launch-commenter-unread.png" });
  commenter = { account: "sample-owner", audience: "private" };
  await button("Retry").click();
  await dialog
    .getByText(
      "Reviews are posted as sample-owner, and only people with access",
    )
    .waitFor();
  const changed = { account: "sample-other", audience: "internal" };
  const shown = commenter;
  commenter = changed;
  await button("Start Checker").click();
  await tryAgain(page);
  await adjust();
  await dialog
    .getByText(
      "Reviews are posted as sample-other, and everyone in the enterprise",
    )
    .waitFor();
  assert.deepEqual(launches.at(-1).comments, shown);
  assert.match(launches.at(-1).prompt, /prints sample-owner,/);
  await button("Start Checker").click();
  await noteIn(dialog).getByText("Proof").waitFor();
  await tryAgain(page);
  await adjust();
  await eventually(() => launches.at(-1).comments.account === "sample-other");
  assert.deepEqual(launches.at(-1).comments, changed);
  assert.match(launches.at(-1).prompt, /prints sample-other,/);
  await button("Start Checker").click({ trial: true });
  await posting.uncheck();
  await button("Start Checker").click();
  await eventually(() => !launches.at(-1).comments);
  assert.doesNotMatch(launches.at(-1).prompt, /You may publish/);
  console.log(
    "comments need a known account, and show who posts after a change",
  );
  // This agent runs the code, so a pull request from a fork cannot start it.
  const panel = async () => {
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    await page.reload();
    await openMore(dialog);
    await button("Review PR").waitFor();
  };
  await panel();
  // It can turn out to be from a fork while the form is open.
  await button("Simplify PR").click();
  await button("Start Trimmer").click({ trial: true });
  prs = [{ ...pull, isCrossRepository: true }];
  await page.clock.runFor(61000);
  await dialog.getByText("it cannot start for a fork").waitFor();
  assert(await button("Start Trimmer").isDisabled());
  await panel();
  assert.equal(await button("Simplify PR").count(), 0);
  await page.screenshot({ path: output + "/launch-fork.png" });
  console.log("a pull request from a fork cannot be simplified");
  // The live page sends the approved plan, and an unsure one never starts again.
  prs = [];
  offer = undefined;
  agents = [
    {
      id: "busy",
      launchId: "33333333-3333-4333-8333-333333333333",
      title: "Busy agent",
      provider: "codex",
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      status: "running",
      updatedAt: new Date().toISOString(),
    },
  ];
  await page.goto(base + "/#projects/" + id + "/tasks/42");
  await page.reload();
  await button("Start").click();
  await choose("Builder");
  await adjust();
  await dialog.getByLabel("Start later").check();
  await dialog.getByLabel("Agent to wait for").selectOption("busy");
  const approved = await readPrompt(dialog);
  await button("Plan Builder").click();
  await page
    .locator(".toast")
    .getByText("Agent planned. It starts when the agent “Busy agent” finishes.")
    .waitFor();
  await dialog.locator(".launch-actions").waitFor({ state: "detached" });
  await eventually(() => planned.length);
  const [create] = planned.splice(0);
  assert.equal(create.type, "create");
  assert.deepEqual(create.condition, { type: "agent", id: "busy" });
  assert.equal(create.request.prompt, approved);
  assert.equal(create.request.account, "one");
  const other = { orchestrator: "orca", provider: "claude", account: "two" };
  const saved = {
    id: create.request.requestId,
    title: "Sample task",
    awaited: "Busy agent",
    condition: create.condition,
    // None of these is what a new form starts with.
    request: {
      ...create.request,
      ...other,
    },
    createdAt: new Date().toISOString(),
    state: { kind: "stopped", reason: "The agent it waited for failed." },
  };
  const unsure = "22222222-2222-4222-8222-222222222222";
  plans = {
    paused: false,
    list: [
      saved,
      {
        ...saved,
        id: unsure,
        title: "Unsure plan",
        request: create.request,
        state: { kind: "unconfirmed", reason: "Paseo did not answer." },
      },
    ],
  };
  const open = (item) =>
    page.goto(base + "/#open/" + encodeURIComponent("Plan:" + item));
  await open(saved.id);
  await page.reload();
  await dialog.getByText("The agent it waited for failed.").waitFor();
  await button("Change").click();
  await dialog.locator(".place").getByText("Planned agent").waitFor();
  await button("Plan Builder").click();
  // Back to the task of the plan.
  await dialog.locator(".launch-actions").waitFor({ state: "detached" });
  await eventually(() => planned.length);
  const [replaced] = planned.splice(0);
  assert.equal(replaced.replaces, saved.id);
  assert.notEqual(replaced.request.requestId, saved.id);
  assert.equal(replaced.request.prompt, saved.request.prompt);
  const { orchestrator, provider, account } = replaced.request;
  assert.deepEqual({ orchestrator, provider, account }, other);
  plans.list.shift();
  await page.goto("about:blank");
  await open(unsure);
  await dialog.getByText("Check Paseo before you start another").waitFor();
  assert.equal(await button("Start now").count(), 0);
  assert.equal(await button("Change").count(), 0);
  await page.screenshot({ path: output + "/plan-unconfirmed.png" });
  await button("Dismiss").click();
  await page.locator(".toast").getByText("Plan removed").waitFor();
  assert.deepEqual(planned, [{ type: "cancel", id: unsure }]);
  // A plan that started opens its agent.
  await open(agents[0].launchId);
  await dialog.getByRole("heading", { name: "Busy agent" }).waitFor();
  console.log(
    "a plan sends the approved prompt, and an unsure one only leaves",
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
