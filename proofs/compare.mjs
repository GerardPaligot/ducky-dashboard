import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";

// Two agents on one task: start both, compare their results and keep one.
const output = fileURLToPath(new URL("output/compare", import.meta.url));
await mkdir(output, { recursive: true });
console.log(output);
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const desktop = { width: 1500, height: 1000 };
const phone = { width: 390, height: 844 };

function tools(page) {
  const dialog = page.getByRole("dialog");
  return {
    dialog,
    button: (name) => dialog.getByRole("button", { name, exact: true }),
    side: (name) => dialog.getByRole("region", { name: "Agent " + name }),
    group: (name) => dialog.getByRole("region", { name, exact: true }),
    form: (name) => dialog.getByRole("group", { name, exact: true }),
    shot: (name) => page.screenshot({ path: output + "/" + name + ".png" }),
    fits: async () =>
      assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)),
  };
}

async function demo() {
  const page = await browser.newPage({ viewport: desktop });
  page.setDefaultTimeout(5000);
  const failures = [];
  const requests = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.route("**/api/**", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const { dialog, button, side, group, form, shot, fits } = tools(page);
  const theme = (name) =>
    page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, name);
  await page.goto(base + "/?demo#projects/browser/tasks/1004");

  // Two results that are already there.
  await button("Compare results").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("task-dark");
  await button("Compare results").click();
  await side("A").getByText("A · Codex").waitFor();
  await side("B").getByText("B · Claude Code").waitFor();
  await side("A").getByText("Not final. This agent is still").waitFor();
  assert.equal(await side("B").getByText("Not final").count(), 0);
  await side("A").getByText("3 files").waitFor();
  assert.match(await side("A").innerText(), /\+11 −1/);
  await side("B").getByText("4 files").waitFor();
  assert.match(await side("B").innerText(), /\+18 −0/);
  await side("A").getByText("CI on #8427").waitFor();
  await side("B").getByText("No linked pull request").waitFor();
  assert.deepEqual(await dialog.locator(".changes-list h3").allTextContents(), [
    "Changed by both 2",
    "Only A 1",
    "Only B 2",
  ]);
  await group("Changed by both").getByText("DownloadsActivity.kt").click();
  const patches = group("Changed by both").locator("pre");
  assert.match(await patches.nth(0).innerText(), /addShortcut\(\)/);
  assert.match(await patches.nth(1).innerText(), /DownloadShortcuts\(this\)/);
  await group("Only A").getByText("ShortcutMenu.kt").click();
  await group("Only A").getByText("B did not change this file.").waitFor();
  await group("Only A").getByText("requestPinShortcut").waitFor();
  const [left, right] = await patches.evaluateAll((all) =>
    all.map((el) => el.getBoundingClientRect().top),
  );
  assert.equal(left, right);
  await fits();
  await shot("results-dark");
  await theme("light");
  await shot("results-light");
  await page.setViewportSize(phone);
  await fits();
  const tops = await patches.evaluateAll((all) =>
    all.map((el) => el.getBoundingClientRect().top),
  );
  assert(tops[0] < tops[1]);
  await shot("results-phone");
  await group("Changed by both").scrollIntoViewIfNeeded();
  await shot("results-files-phone");
  await page.setViewportSize(desktop);
  await theme("dark");

  // Keep one, change it, then remove it.
  await side("B").getByText("Keep this result").click();
  await side("B").getByText("Kept", { exact: true }).waitFor();
  await side("A").getByText("Keep this result").click();
  await side("A").getByText("Kept", { exact: true }).waitFor();
  assert.equal(await dialog.getByText("Kept", { exact: true }).count(), 1);
  await shot("kept-dark");
  await button("Close").click();
  const row = (title) => dialog.locator(".session").filter({ hasText: title });
  await row("Downloads shortcuts").getByText("Kept", { exact: true }).waitFor();
  await dialog.getByText("Kept result: Downloads shortcuts").waitFor();
  await shot("task-kept-dark");
  await button("Remove the mark").click();
  await dialog.getByText(/^Kept/).first().waitFor({ state: "detached" });

  // Two new agents, each with its own choices.
  await button("Start two agents").click();
  await dialog.getByText("Both start from commit 4c5d6e7").waitFor();
  await dialog.getByText("about twice the tokens of one run").waitFor();
  const provider = (name) => form(name).getByLabel("Provider");
  assert.equal(await provider("Agent A").inputValue(), "codex");
  assert.equal(await provider("Agent B").inputValue(), "claude");
  await form("Agent B").getByLabel("Model").selectOption("demo-claude");
  await form("Agent B").getByLabel("Reasoning").selectOption("high");
  await form("Agent B").getByText("Save for dstack:auto").click();
  await form("Agent B").getByText("Saved for dstack:auto in this").waitFor();
  await form("Agent A").getByText("Standard choices.").waitFor();
  assert.equal(await form("Agent A").getByLabel("Model").inputValue(), "");
  const keys = await page.evaluate(() => Object.keys(localStorage));
  assert(!keys.some((key) => key.includes("defaults")));
  const profile = dialog.getByLabel("Profile");
  assert.deepEqual(await profile.locator("option").allInnerTexts(), [
    "dstack:auto",
    "Custom",
  ]);
  await profile.selectOption("custom");
  assert(await button("Start both agents").isDisabled());
  await dialog.getByLabel(/^Instructions/).fill("Keep the change small");
  for (const name of ["Agent A", "Agent B"]) {
    await form(name)
      .getByText(/Prompt preview/)
      .click();
    assert.match(
      await form(name).locator("pre").innerText(),
      /starts at commit 4c5d6e70+ of[\s\S]*Keep the change small/,
    );
    await form(name)
      .getByText(/Prompt preview/)
      .click();
  }
  await profile.selectOption("auto");
  assert.equal(
    await form("Agent B").getByLabel("Model").inputValue(),
    "demo-claude",
  );
  await shot("form-dark");
  await theme("light");
  await shot("form-light");
  await page.setViewportSize(phone);
  await fits();
  await shot("form-phone");
  await page.setViewportSize(desktop);
  await theme("dark");
  await button("Start both agents").click();
  await page.getByText("Demo · Two agents launched").waitFor();
  assert.equal(await dialog.locator(".session").count(), 4);

  // The new pair is compared first, and any other agent can be chosen.
  await button("Compare results").click();
  const choice = side("A").getByLabel("Agent for A");
  assert.match(
    await choice.locator("option:checked").innerText(),
    /^dstack:auto · Codex/,
  );
  await choice.selectOption({
    label: "Latest downloads shortcut · Claude Code",
  });
  await side("A").getByText("A · Claude Code").waitFor();
  await side("A").getByText("4 files").waitFor();
  await page.keyboard.press("Escape");
  await dialog.getByRole("heading", { name: "Add shortcuts to" }).waitFor();
  assert.deepEqual(requests, []);
  assert.deepEqual(failures, []);
  await page.close();
  console.log("the demo starts, compares and keeps without a request");
}

const projectId = "11111111-1111-4111-8111-111111111111";
const commit = "c".repeat(40);
const task = { id: "42", title: "Sample task", url: "" };
const project = {
  id: projectId,
  name: "Backlog",
  repository: "example/app",
  sourceId: "/work/app",
  workspaceId: "/work/app",
  workspaceName: "Base",
  tasks: { tracker: "asana", kind: "project", id: "7" },
};
const agent = (id, more) => ({
  id,
  title: "Agent " + id,
  orchestrator: "paseo",
  provider: "codex",
  status: "done",
  canStop: true,
  canOpen: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  taskId: "42",
  workspace: { id: "/work/" + id, name: id },
  ...more,
});
const file = (path, added) => ({ path, status: "changed", added, removed: 0 });

// Answers like the server, from state that a scenario can change.
async function live(state) {
  const page = await browser.newPage({ viewport: desktop });
  page.setDefaultTimeout(6000);
  await page.clock.install();
  const all = {
    agents: [],
    assignments: [],
    changes: {},
    errors: {},
    kept: {},
    launch: () => ({ status: 500, json: { error: "Proof" } }),
    start: { commit, latest: true },
    posts: [],
    ...state,
  };
  const { posts } = all;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (url.origin !== base) return route.abort();
    if (!pathname.startsWith("/api/")) return route.continue();
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push([pathname, body]);
      if (pathname === "/api/launch")
        return route.fulfill(await all.launch(body));
      if (pathname === "/api/kept") {
        if (body.agentId) all.kept[body.taskId] = body.agentId;
        else delete all.kept[body.taskId];
        return route.fulfill({ json: {} });
      }
      return route.fulfill({ status: 500, json: { error: "Unexpected" } });
    }
    if (pathname === "/api/models") return route.fulfill({ json: [] });
    if (pathname === "/api/accounts")
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (pathname.endsWith("/start")) return route.fulfill({ json: all.start });
    if (pathname.includes("/tasks/"))
      return route.fulfill({ json: { task, prs: [] } });
    if (pathname === "/api/changes") {
      const id = url.searchParams.get("id");
      const path = url.searchParams.get("file");
      const files = all.changes[id];
      if (!files)
        return route.fulfill({
          status: 502,
          json: { error: "Ducky could not read this checkout." },
        });
      return route.fulfill({
        json: path
          ? {
              patch: `@@ -1 +1 @@\n+${id} ${path} ${files.find((f) => f.path === path)?.added}`,
              cut: false,
            }
          : { base: "origin/main", files, hidden: all.hidden?.[id] ?? 0 },
      });
    }
    if (pathname !== "/api/snapshot" && !pathname.startsWith("/api/projects/"))
      return route.fulfill({ status: 404, json: { error: "Proof" } });
    if (all.down) return route.fulfill({ status: 500, json: {} });
    return route.fulfill({
      json: {
        agents: all.agents,
        assignments: all.assignments,
        kept: all.kept,
        prs: [],
        issues: [],
        tasks: [task],
        projects: [project],
        sources: [
          {
            id: "/work/app",
            name: "App",
            enabled: true,
            canStart: true,
            repository: "example/app",
            workspaceCount: 1,
            workspaces: [{ id: "/work/app", name: "Base" }],
            orchestrators: ["paseo"],
          },
        ],
        errors: all.errors,
        csrf: "proof",
      },
    });
  });
  await page.goto(base + "/#projects/" + projectId + "/tasks/42");
  // The overview refreshes every 15 seconds, and the project every 30.
  const refresh = () => page.clock.runFor(31000);
  const launches = () =>
    posts.filter(([path]) => path === "/api/launch").map(([, body]) => body);
  return { page, all, posts, launches, refresh, ...tools(page) };
}

const record = ({ prompt: _, ...launch }, more) => ({
  ...launch,
  createdAt: new Date().toISOString(),
  status: "started",
  ...more,
});

async function refused() {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let refuse = true;
  const view = await live({
    start: { commit, latest: false },
    launch: async (body) => {
      if (body.provider === "claude" && refuse) {
        await held;
        return { status: 409, json: { error: "Nothing was started." } };
      }
      const { requestId } = body;
      const assignment = record(body, { agentId: requestId });
      view.all.assignments.unshift(assignment);
      view.all.agents.push(
        agent(requestId, { launchId: requestId, status: "running" }),
      );
      return { json: { assignment } };
    },
  });
  const { page, dialog, button, form, launches, shot, refresh } = view;
  await button("Start two agents").click();
  await dialog.getByText("Both start from commit ccccccc").waitFor();
  await dialog.getByText("so a newer commit may exist").waitFor();
  const instructions = dialog.getByLabel(/^Instructions/);
  await instructions.fill("Same for both");
  await button("Start both agents").click();
  await form("Agent A").getByText("Started.").waitFor();
  // Nothing closes the form while a launch runs.
  await page.keyboard.press("Escape");
  await button("Close").click();
  await form("Agent B").getByText("Creating worktree").waitFor();
  // A refresh can read a launch that the server then refuses and forgets.
  const claude = launches().find((launch) => launch.provider === "claude");
  view.all.assignments.unshift(record(claude, { status: "uncertain" }));
  await refresh();
  view.all.assignments.shift();
  release();
  await form("Agent B").getByText("Nothing was started.").waitFor();
  assert(await instructions.isDisabled());
  assert(await dialog.getByLabel("Profile").isDisabled());
  assert(await form("Agent A").getByLabel("Provider").isDisabled());
  assert(await form("Agent B").getByLabel("Provider").isEnabled());
  await shot("one-refused-dark");
  await page.setViewportSize(phone);
  await view.fits();
  await shot("one-refused-phone");
  await page.setViewportSize(desktop);
  // A failed refresh keeps the form, its launch IDs and what has started.
  view.all.down = true;
  await refresh();
  await dialog.getByText("Ducky cannot read this task now.").waitFor();
  await form("Agent A").getByText("Started.").waitFor();
  assert(await button("Start the missing agent").isDisabled());
  view.all.down = false;
  await refresh();
  refuse = false;
  await button("Start the missing agent").click();
  await page.getByText("Two agents launched").waitFor();
  const [a, b, retry] = launches();
  assert.equal(launches().length, 3);
  assert.equal(retry.requestId, b.requestId);
  assert.notEqual(a.requestId, b.requestId);
  for (const launch of [a, b, retry]) {
    assert.deepEqual(launch.comparison, { ...a.comparison, commit });
    assert.equal(launch.instructions, "Same for both");
    assert.match(launch.prompt, new RegExp("starts at commit " + commit));
  }
  await button("Compare results").waitFor();
  await page.close();
  console.log("a refused agent starts again with its ID, and the other once");
}

async function unconfirmed() {
  const view = await live({
    // The answer of A is lost, but the server saved the launch.
    launch: (body) => {
      const lost = body.provider === "codex";
      if (lost)
        view.all.assignments.unshift(record(body, { status: "uncertain" }));
      return { status: lost ? 503 : 409, json: { error: "Proof stopped." } };
    },
  });
  const { page, dialog, button, form, launches, refresh } = view;
  await button("Start two agents").click();
  await button("Start both agents").click();
  await form("Agent A").getByText("Unconfirmed. Check Paseo.").waitFor();
  assert.equal(await form("Agent A").getByText("Proof stopped.").count(), 0);
  await form("Agent B").getByText("Proof stopped.").waitFor();
  await button("Start the missing agent").click();
  await form("Agent B").getByText("Proof stopped.").waitFor();
  assert.deepEqual(
    launches().map((l) => l.provider),
    ["codex", "claude", "claude"],
  );
  await button("Cancel").click();

  // Later, the panel offers the missing agent with the same instructions.
  Object.assign(view.all.assignments[0], {
    status: "started",
    agentId: "first",
    instructions: "From before",
  });
  view.all.agents.push(agent("first"));
  view.all.errors = { orca: "Check Orca." };
  await refresh();
  await dialog.getByText("Agent first").first().waitFor();
  assert.equal(await button("Start it").count(), 0);
  view.all.errors = {};
  await refresh();
  await dialog.getByText("The other agent has not started.").waitFor();
  await view.shot("missing-task-dark");
  await page.setViewportSize(phone);
  await view.fits();
  await button("Start it").scrollIntoViewIfNeeded();
  await view.shot("missing-task-phone");
  await page.setViewportSize(desktop);
  await button("Start it").click();
  const instructions = dialog.getByLabel(/^Instructions/);
  assert.equal(await instructions.inputValue(), "From before");
  assert(await instructions.isDisabled());
  assert.equal(await form("Missing agent").count(), 1);
  assert.equal(
    await form("Missing agent").getByLabel("Provider").inputValue(),
    "claude",
  );
  await view.shot("missing-form-dark");
  await button("Start the missing agent").click();
  await form("Missing agent").getByText("Proof stopped.").waitFor();
  const last = launches().at(-1);
  assert.deepEqual(last.comparison, launches()[0].comparison);
  assert.equal(last.instructions, "From before");
  assert.equal(launches().filter((l) => l.provider === "codex").length, 1);
  // One agent can be enough, and the panel stops asking.
  await button("Cancel").click();
  await button("Dismiss").click();
  const missing = dialog.getByText("The other agent has not started.");
  await missing.waitFor({ state: "detached" });
  await page.reload();
  await dialog.getByText("Agent first").first().waitFor();
  assert.equal(await missing.count(), 0);
  await page.close();
  console.log("a lost answer locks its side, and the panel offers the other");
}

async function results() {
  const { page, all, posts, dialog, button, side, group, shot, refresh } =
    await live({
      agents: [
        agent("one", { status: "running" }),
        agent("two"),
        agent("three", { workspace: { id: "/work/app", name: "Base" } }),
      ],
      changes: { one: [file("both.ts", 1), file("one.ts", 1)] },
      kept: { 42: "two" },
    });
  // The mark comes from the snapshot.
  await dialog.getByText("Kept result: Agent two").waitFor();
  await button("Compare results").click();
  await side("B").getByText("Kept", { exact: true }).waitFor();
  await side("B").getByText("Ducky could not read this checkout.").waitFor();
  await side("A").getByText("2 files").waitFor();
  await group("Changed by A").getByText("one.ts").waitFor();
  await dialog.getByText("Ducky cannot tell which files both").waitFor();
  const blocked = side("A").locator("option").filter({ hasText: "three" });
  assert(await blocked.isDisabled());
  assert.match(await blocked.innerText(), /main checkout/);
  await shot("unreadable-dark");
  all.changes.two = [file("both.ts", 5)];
  await side("B").getByRole("button", { name: "Retry" }).click();
  await side("B").getByText("1 file", { exact: true }).waitFor();
  await group("Changed by both").getByText("both.ts").click();
  await group("Changed by both").getByText("+one both.ts 1").waitFor();
  await group("Changed by both").getByText("+two both.ts 5").waitFor();

  // The side that works refreshes, with its open patches.
  all.changes.one = [file("both.ts", 9), file("one.ts", 1), file("new.ts", 1)];
  await refresh();
  await side("A").getByText("3 files").waitFor();
  await group("Changed by both").getByText("+one both.ts 9").waitFor();
  await side("A").getByText("Not final.").waitFor();
  // Its last edits come with the end of the run.
  all.agents[0] = { ...all.agents[0], status: "done", updatedAt: "later" };
  all.changes.one = [file("both.ts", 10)];
  all.hidden = { one: 7 };
  await refresh();
  await side("A").getByText("8 files").waitFor();
  await side("A").getByText("The list of A is cut.").waitFor();
  assert.equal(await side("A").getByText("Not final.").count(), 0);
  await shot("cut-dark");

  await side("A").getByText("Keep this result").click();
  await side("A").getByText("Kept", { exact: true }).waitFor();
  assert.deepEqual(posts, [["/api/kept", { taskId: "42", agentId: "one" }]]);
  // An agent can go away while its result is on screen.
  all.agents.splice(0, 1);
  await refresh();
  await side("A").getByText("This agent is no longer available.").waitFor();
  await side("B").getByText("1 file", { exact: true }).waitFor();
  await shot("gone-dark");
  await button("Close").click();
  await dialog.getByText("The agent of the kept result is no longer").waitFor();
  await dialog.getByText("Comparing needs two agents").waitFor();
  await shot("kept-gone-dark");
  await button("Remove the mark").click();
  await dialog
    .getByText("The agent of the kept result")
    .waitFor({ state: "detached" });
  assert.deepEqual(posts.at(-1)[1], { taskId: "42", agentId: null });
  await page.close();
  console.log("each side refreshes and fails alone, and the mark is saved");
}

try {
  await demo();
  await refused();
  await unconfirmed();
  await results();
} catch (error) {
  await showFailure(browser, "compare");
  throw error;
} finally {
  await browser.close();
  await close();
}
