import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { areaViewsOf } from "./lib/views.mjs";

const upTo = (most) => Array.from({ length: most }, (_, i) => String(i + 1));
const timer = "projects/recipes/tasks/example%2Frecipes%2341";
const change = "Change this limit";

const parts = ({ page, map, now }) => ({
  // The limit of the Mac on Settings, or the one of a project in its tab.
  running: map.getByLabel("Agents at the same time"),
  reviewing: map.getByLabel("Reviewers for one pull request"),
  slow: map.getByText(
    "Several agents at the same time can make the Mac slow.",
    { exact: true },
  ),
  opens: map.getByRole("listitem", {
    name: "A pull request opens",
    exact: true,
  }),
  panel: now,
  hash: () => new URL(page.url()).hash,
  saved: () => page.getByText("Limit saved").waitFor(),
});

const optionsOf = (select) => select.locator("option").allTextContents();

// The limit of the Mac, and what waits for it.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, nav, tabs, narrow, wide } = demo;
  const { running, slow, panel, hash, saved } = parts(demo);
  const views = areaViewsOf(demo);
  const goTo = (address) =>
    page.evaluate((value) => {
      location.hash = value;
    }, address);

  await button("Settings").click();
  assert.equal(await running.inputValue(), "3");
  assert.deepEqual(await optionsOf(running), [...upTo(20), "No limit"]);
  await slow.waitFor();
  await views("settings", map);

  // The page Agents shows the value, and leads to it. On a computer and on a phone.
  const shown = map.locator(".plan-limit");
  for (const [resize, value, label] of [
    [wide, "none", "No limit"],
    [narrow, "5", "5"],
    [wide, "3", "3"],
  ]) {
    await resize();
    await running.selectOption(value);
    await saved();
    assert.equal(await running.inputValue(), value);
    // Always the same sentence, and nothing to confirm.
    assert(await slow.isVisible());
    assert.equal(await dialog.count(), 0);
    await button("Agents").click();
    assert.equal(
      await shown.locator("span").innerText(),
      "Agents at the same time: " + label,
    );
    await shown.getByRole("link", { name: "Change in Settings" }).click();
    await running.waitFor();
    assert.equal(hash(), "#settings");
    assert.equal(await running.inputValue(), value);
  }
  await button("Agents").click();
  await views("agents", map, shown);

  // A task waits for the limit of its project. The link opens the tab under the task,
  // also after a reload.
  const steps = dialog.getByRole("region", { name: "Steps", exact: true });
  const line = (name) => steps.locator("ol > li").filter({ hasText: name });
  const waiting = async (note, ...names) => {
    await panel.getByText(note).waitFor();
    await demo.openLine("Steps");
    for (const name of ["Taster", "Stopwatch"])
      await line(name)
        .getByText(names.includes(name) ? "Waiting for room" : "Working", {
          exact: true,
        })
        .waitFor();
  };
  await goTo("projects/recipes");
  await tabs.getByText("Tasks").click();
  await goTo(timer);
  await waiting(
    "2 of 2 agents are running in this project.",
    "Taster",
    "Stopwatch",
  );
  await views("task-waits", dialog, panel);
  await panel.getByRole("link", { name: change }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(hash(), "#projects/recipes/workflow");
  assert.equal(await running.inputValue(), "2");
  await page.reload();
  assert.equal(await running.inputValue(), "2");
  const pressed = () => tabs.locator("[aria-pressed=true]").innerText();
  assert.match(await pressed(), /^Workflow/);
  // Each tab has an address, and the one of a task goes back to it.
  await tabs.getByText("Team").click();
  assert.equal(hash(), "#projects/recipes/team");
  await tabs.getByText("Workflow").click();
  assert.equal(hash(), "#projects/recipes/workflow");
  await goTo(timer);
  await panel.waitFor();
  await page.goBack();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await running.inputValue(), "2");
  // The same from another page, where the task has no address, and on a phone.
  await narrow();
  await demo.openTask("Set a timer for each step");
  await panel.getByRole("link", { name: change }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await running.inputValue(), "2");
  assert(await demo.fits(map));
  await wide();

  // A lower value stops no agent.
  await running.selectOption("1");
  await saved();
  await goTo(timer);
  await waiting(
    "2 agents are running in this project, and the limit is 1 now.",
    "Taster",
    "Stopwatch",
  );
  await goTo("projects/recipes/workflow");
  await tabs.getByText("Team").click();
  const working = map.locator(".row.agent").filter({ hasText: "Working" });
  for (const name of ["#32 · Stopwatch", "#35 · Untangler"])
    await working.filter({ hasText: name }).waitFor();
  assert.equal(await map.getByText(/#41 · (Taster|Stopwatch)/).count(), 0);

  // One above the limit of the Mac changes nothing there. The third place is free, so
  // one reviewer starts, and the other one waits for the Mac.
  await tabs.getByText("Workflow").click();
  const above = map.getByText("The limit of the Mac applies");
  assert.equal(await above.count(), 0);
  await running.selectOption("3");
  await saved();
  assert.equal(await above.count(), 0);
  await running.selectOption("8");
  await above.waitFor();
  assert.equal(
    await above.innerText(),
    "The limit of the Mac applies, because it is lower: 3. Open Settings",
  );
  await views("above-mac", map, running);
  await goTo(timer);
  await waiting("3 of 3 agents are running on this Mac.", "Stopwatch");
  await views("task-waits-for-mac", dialog, panel);
  await panel.getByRole("link", { name: change }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(hash(), "#settings");
  // On this page too, the link leads to the setting under the dialog.
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox", { name: "Search" }).fill("Set a timer");
  await dialog.locator(".row").filter({ hasText: "Workflow" }).first().click();
  await panel.getByRole("link", { name: change }).click();
  await dialog.waitFor({ state: "detached" });

  // Without a limit, it starts, and no text speaks about places.
  await running.selectOption("none");
  await saved();
  await goTo(timer);
  await demo.openLine("Steps");
  await line("Stopwatch").getByText("Working", { exact: true }).waitFor();
  assert.equal(
    await dialog.getByText(/\d+ agents? (is|are) running/).count(),
    0,
  );
  assert.equal(await dialog.getByRole("link", { name: change }).count(), 0);
  await goTo("projects/recipes/workflow");
  await above.waitFor({ state: "detached" });

  // A planned agent waits for the Mac too, and starts with a higher limit.
  await goTo("settings");
  await running.selectOption("4");
  await saved();
  await button("Overview").click();
  // The recipes have other plans.
  const plan = map
    .locator(".session.plan")
    .filter({ hasText: "Add a shortcut for new tabs" });
  await plan.locator(".row").click();
  await button("Simulate: condition met").click();
  await plan.getByText("4 of 4 agents are running on this Mac.").waitFor();
  await views("plan-waits", map, plan);
  await plan.locator(".row").click();
  const why = dialog.getByText("4 of 4 agents are running on this Mac.");
  await why.waitFor();
  await views("plan-panel", dialog, why);
  await dialog.getByRole("link", { name: change }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(hash(), "#settings");
  await button("Overview").click();
  await plan.getByRole("link", { name: change }).click();
  await running.selectOption("5");
  await saved();
  await nav.getByRole("button", { name: "Overview" }).click();
  await map
    .locator(".row.agent")
    .filter({ hasText: "Add a shortcut for new… · Implementer" })
    .waitFor();
  assert.equal(await plan.count(), 0);
});

// The limits of a project, and the trigger that is full.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, narrow, wide } = demo;
  const { running, reviewing, opens, saved } = parts(demo);
  const views = areaViewsOf(demo);
  const visit = async (project) => {
    await page.goto("about:blank");
    await page.goto(`${base}/?demo#projects/${project}/workflow`);
    await running.waitFor();
  };

  // Also when its workflow is off, or when it has no bots.
  await visit("browser");
  await map.locator("h2 code").getByText("Off").waitFor();
  assert.equal(await running.inputValue(), "same");
  assert.deepEqual(await optionsOf(running), ["Same as the Mac", ...upTo(20)]);
  assert.equal(await reviewing.inputValue(), "6");
  assert.deepEqual(await optionsOf(reviewing), upTo(10));
  await visit("notes");
  await map.getByText("This project has no bots yet.").first().waitFor();
  assert.equal(await reviewing.count(), 0);
  await running.selectOption("1");
  await saved();
  await tabs.getByText("Overview").click();
  await tabs.getByText("Workflow").click();
  assert.equal(await running.inputValue(), "1");
  await views("no-bots", map);

  // The number of reviewers cannot go below those that are there.
  await visit("recipes");
  assert.equal(await reviewing.inputValue(), "6");
  assert.deepEqual(await optionsOf(reviewing), [
    "1 · Remove 1 first",
    ...upTo(10).slice(1),
  ]);
  assert.deepEqual(
    await reviewing.locator("option:disabled").allTextContents(),
    ["1 · Remove 1 first"],
  );
  await opens.getByText("It takes up to 6 bots").waitFor();
  const full = opens.getByText(
    "“A pull request opens” is full, because “Reviewers for one pull request” is 2. Remove a bot first, or choose a higher number.",
  );
  const adding = opens.getByRole("combobox", { name: /^Add a bot/ });
  for (const [resize, name] of [
    [wide, "computer"],
    [narrow, "phone"],
  ]) {
    await resize();
    assert.equal(await full.count(), 0);
    await reviewing.selectOption("2");
    await saved();
    await full.waitFor();
    assert.deepEqual(await optionsOf(adding), ["Full"]);
    await opens.getByText("It takes up to 2 bots").waitFor();
    if (name === "computer") {
      await map
        .locator(".workflow-bot")
        .filter({ hasText: "Quiet taster" })
        .dragTo(opens.locator(".slot"));
      await opens.getByRole("alert").waitFor();
      // It says so once.
      assert.equal(await full.count(), 1);
      assert.equal(await opens.locator(".chosen-bot").count(), 2);
      await views("full", map, opens);
    }
    await reviewing.selectOption("10");
    await opens.getByText("It takes up to 10 bots").waitFor();
    await full.waitFor({ state: "detached" });
    await later(page.locator(".toast"), { state: "hidden" });
  }
  await wide();
  // More than three fit now.
  for (const label of ["Quiet taster", "Inspector"]) {
    await adding.selectOption({ label });
    await opens.getByRole("button", { name: "Remove " + label }).waitFor();
  }
  assert.equal(await opens.locator(".chosen-bot").count(), 4);
  assert.equal((await optionsOf(reviewing))[2], "3 · Remove 1 first");
});

// Outside the demo: what the page sends, what Ducky refuses, and ten reviewers.
await prove(async (tools) => {
  const { page, base, map, dialog, button, tabs, shot, narrow, wide, fits } =
    tools;
  const { running, reviewing, opens, hash } = parts(tools);
  const root = "/work/app";
  const [id, twin] = [crypto.randomUUID(), crypto.randomUUID()];
  const coder = bot(root, "Coder");
  // Long names take the most room.
  const team = upTo(10).map((n) =>
    bot(root, `Careful reviewer ${n}`, { kind: "reviewer", comments: true }),
  );
  const task = {
    ...{ id: "42", title: "Sample task", url: "" },
    projects: [{ id: "7", name: "Backlog" }],
  };
  const project = (id, name) =>
    withServices({
      ...{ id, name, repository: "example/app", sourceId: root },
      ...{ workspaceId: root, workspaceName: "Base" },
      tasks: { tracker: "asana", kind: "project", id: "7" },
    });
  const server = { posts: [], limits: undefined, refused: undefined };
  const planned = {
    ...{ id: crypto.randomUUID(), title: "Sample plan", awaited: "Sample" },
    condition: { type: "task", id: "42" },
    createdAt: "2026-01-01T00:00:00.000Z",
    request: {
      ...{ requestId: crypto.randomUUID(), projectId: id, profile: "auto" },
      ...{ orchestrator: "paseo", provider: "codex", instructions: "" },
      prompt: "Sample prompt",
    },
    state: {
      ...{ kind: "waiting", note: "1 of 1 agent is running in this project." },
      queue: { since: "2026-01-01T00:00:00.000Z", by: "project" },
    },
  };
  const overview = () => ({
    ...{ agents: [], prs: [], issues: [], errors: {}, csrf: "proof" },
    ...{ tasks: [task], bots: [coder, ...team], limits: server.limits },
    projects: [project(id, "Backlog"), project(twin, "Twin")],
    plans: { paused: false, list: [planned] },
    workflows: {
      saved: [
        {
          ...{ sourceId: root, on: true, openPR: true, fix: "author" },
          review: team.map((b) => b.id),
        },
      ],
      runs: [],
    },
    sources: [
      {
        ...{ id: root, name: "App", repository: "example/app" },
        ...{ orchestrators: ["paseo"], canStart: true },
        ...{ workspaceCount: 1, workspaces: [{ id: root, name: "Base" }] },
      },
    ],
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      server.posts.push([pathname, body]);
      await server.held;
      if (server.refused)
        return route.fulfill({ status: 409, json: { error: server.refused } });
      server.limits = server.next ?? server.limits;
      return route.fulfill({
        json: {
          ok: true,
          assignment: {
            ...body,
            status: "started",
            createdAt: "2026-01-01T00:00:00Z",
          },
        },
      });
    }
    const json =
      pathname === "/api/models"
        ? []
        : pathname === "/api/accounts"
          ? {
              accounts: [{ id: "one", name: "One", usable: true }],
              sourceId: root,
            }
          : pathname.endsWith("/commenter")
            ? { account: "sample-owner", audience: "private" }
            : pathname.endsWith("/start")
              ? { commit: "a".repeat(40), latest: true, base: "trunk" }
              : pathname.includes("/tasks/")
                ? { task, prs: [] }
                : overview();
    return route.fulfill({ json });
  });
  const visit = async (address, from = base) => {
    await page.goto("about:blank");
    await page.goto(from + "/#" + address);
  };

  // An older Ducky sends no limits, so the first ones are there. A new value is on
  // screen before the answer, on this Mac and on a paired device.
  const device = await pairedDevice(page, base);
  for (const from of [base, device]) {
    Object.assign(server, { limits: undefined, posts: [] });
    await visit("settings", from);
    assert.equal(await running.inputValue(), "3");
    const { promise, resolve } = Promise.withResolvers();
    Object.assign(server, {
      held: promise,
      next: { running: "none", projects: [] },
    });
    await running.selectOption("none");
    // React shows it a moment after the click, and Ducky did not answer yet.
    await running
      .locator("option:checked")
      .getByText("No limit", { exact: true })
      .waitFor({ state: "attached" });
    resolve();
    await page.getByText("Limit saved").waitFor();
    assert.equal(await running.inputValue(), "none");
    assert.deepEqual(server.posts, [
      ["/api/limits", { type: "mac", running: "none" }],
    ]);
  }

  // Two projects with the same checkout have the same limits. A page that is behind
  // shows why Ducky refuses, and the value goes back.
  Object.assign(server, {
    posts: [],
    limits: {
      running: 3,
      projects: [{ sourceId: root, running: 1, reviewers: 10 }],
    },
    next: undefined,
  });
  for (const project of [id, twin]) {
    await visit(`projects/${project}/workflow`);
    assert.equal(await running.inputValue(), "1");
    assert.equal(await reviewing.inputValue(), "10");
  }
  assert.equal((await optionsOf(reviewing))[5], "6 · Remove 4 first");
  server.refused = "Add this project to Ducky first.";
  await running.selectOption("2");
  await map.getByRole("alert").getByText(server.refused).waitFor();
  assert.equal(await running.inputValue(), "1");
  await shot("refused-dark");
  server.refused = undefined;
  await running.selectOption("same");
  await page.getByText("Limit saved").waitFor();
  assert.deepEqual(server.posts, [
    ["/api/limits", { type: "project", sourceId: root, running: 2 }],
    ["/api/limits", { type: "project", sourceId: root, running: "same" }],
  ]);

  // A planned agent that waits for its project leads to the tab of this project.
  await visit("overview");
  const plan = map.locator(".session.plan");
  await plan.getByText("1 of 1 agent is running in this project.").waitFor();
  await narrow();
  assert(await fits(map));
  await plan.getByRole("link", { name: change }).click();
  await running.waitFor();
  assert.equal(hash(), `#projects/${id}/workflow`);

  // Ten reviewers, on a phone too.
  assert.equal(await opens.locator(".chosen-bot").count(), 10);
  await opens.scrollIntoViewIfNeeded();
  assert(await fits(map));
  await shot("ten-in-trigger-phone");
  await wide();
  await visit(`projects/${id}/tasks/42`);
  await button("Start").click();
  await dialog.getByRole("radio", { name: /^Coder/ }).check();
  const group = dialog.getByRole("group", { name: "Reviewers for this task" });
  const boxes = group.getByRole("checkbox");
  await button("Start Coder").click({ trial: true });
  assert.equal(await boxes.count(), 10);
  // Each one is whole, and none covers another one.
  const apart = async () => {
    const outer = await dialog.boundingBox();
    const steps = await dialog
      .getByRole("list", { name: "Next steps" })
      .locator(".member")
      .evaluateAll((all) =>
        all.map((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return { left, right, top, bottom };
        }),
      );
    // The word beside them stays on one line.
    const word = group.locator("xpath=..").getByText("review", { exact: true });
    assert((await word.boundingBox()).height < 25);
    // The author opens the pull request and fixes the findings, and the owner merges.
    assert.equal(steps.length, 13);
    for (const [i, a] of steps.entries()) {
      assert(a.left >= outer.x && a.right <= outer.x + outer.width);
      for (const b of steps.slice(i + 1))
        assert(
          a.right <= b.left ||
            b.right <= a.left ||
            a.bottom <= b.top ||
            b.bottom <= a.top,
          "Two members of the team overlap.",
        );
    }
  };
  for (const [resize, size] of [
    [wide, "computer"],
    [narrow, "phone"],
  ]) {
    await resize();
    assert(await fits(dialog), size);
    await apart();
    for (const theme of ["dark", "light"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await group.scrollIntoViewIfNeeded();
      await shot(`ten-${size}-${theme}`);
    }
    await button("See the full prompts").click();
    assert.equal(
      await dialog.getByRole("tab", { name: /^Review/ }).count(),
      10,
    );
    assert(await fits(dialog), size);
    await shot("ten-prompts-" + size);
    await button("Back").click();
  }
  // One can be left out for this task, and the others start.
  await boxes.nth(3).click();
  server.posts = [];
  await button("Start Coder").click();
  await page.getByText("Agent launched").waitFor();
  assert.deepEqual(
    server.posts[0][1].workflow.review.map((r) => r.bot.id),
    team.filter((_, i) => i !== 3).map((b) => b.id),
  );
});
