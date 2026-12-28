import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf } from "./lib/views.mjs";

const parts = (page) => {
  const rule = (name) =>
    page.getByRole("region", { name: `When ${name} reviews`, exact: true });
  const at = (name) => ({
    area: rule(name),
    choice: rule(name).getByLabel("When does it review?"),
    list: rule(name).getByLabel("A changed file is in this list"),
    lines: rule(name).getByLabel("At least this many lines changed"),
    says: (text) => rule(name).getByText(text).waitFor(),
    press: (text) =>
      rule(name).getByRole("button", { name: text, exact: true }),
  });
  return { taster: at("Taster"), stopwatch: at("Stopwatch"), at };
};

const everythingElse = "!docs/\n!*.md\n!*.mdx\n!*.rst\n!*.adoc";

// The setting, one task, and a reviewer that starts anyway.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, tabs, base } = demo;
  const { pickBot, adjust, field, narrow, wide, fits } = demo;
  const { newAgent, openMore } = demo;
  const { taster, stopwatch } = parts(page);
  const views = areaViewsOf(demo);
  const tab = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/recipes/workflow");
    await stopwatch.area.waitFor();
  };

  // One of them always reviews, and says why.
  await tab();
  assert(await taster.choice.isDisabled());
  assert.equal(await taster.choice.inputValue(), "always");
  await taster.says(
    "Taster always reviews, so that no pull request goes without a review.",
  );
  await stopwatch.says("It reviews only when more than documentation changed.");
  await views("saved", map, stopwatch.area);

  // The form starts from what is saved, and tries it on what was merged.
  await stopwatch.press("Change when it reviews").click();
  assert.equal(await stopwatch.list.inputValue(), everythingElse);
  const skipped = (count) =>
    stopwatch.says(
      `It would have skipped ${count} of the last 50 merged pull requests.`,
    );
  await skipped(5);
  await stopwatch.says("app/timer/steps.ts");
  await stopwatch.says("docs/kitchen.md");
  await views("example", map, stopwatch.press("Save"));

  // Each change of the draft changes the number and the files.
  await stopwatch.list.fill("server/\n!*.sql");
  await skipped(35);
  await stopwatch.says("server/recipes.ts");
  await stopwatch.says("app/timer/steps.ts");
  await stopwatch.lines.fill("20");
  await skipped(39);
  await stopwatch.list.fill("");
  await skipped(11);
  assert.equal(await stopwatch.area.getByText("In the list").count(), 0);

  // A list that nothing is in, and what cannot be saved.
  await stopwatch.list.fill("sever/");
  await stopwatch.says("No file of these pull requests is in this list.");
  await skipped(50);
  await views("nothing-matches", map, stopwatch.press("Save"));
  await stopwatch.list.fill("/server");
  await stopwatch.says("without a / before it");
  assert(await stopwatch.press("Save").isDisabled());
  await stopwatch.list.fill("server/");
  await stopwatch.lines.fill("0");
  await stopwatch.says("Write a whole number of lines, from 1 to 100,000.");
  assert(await stopwatch.press("Save").isDisabled());
  await stopwatch.list.fill("");
  await stopwatch.lines.fill("");
  await stopwatch.says("Write a list or a number to see an example.");
  assert(await stopwatch.press("Save").isDisabled());

  // Cancel keeps what was saved.
  await stopwatch.press("Cancel").click();
  await stopwatch.says("It reviews only when more than documentation changed.");

  // Always needs no form. The choice comes back empty.
  await stopwatch.choice.selectOption("Always");
  await page.getByText("Choice saved").waitFor();
  await stopwatch.press("Change when it reviews").waitFor({
    state: "detached",
  });
  await later(page.locator(".toast"), { state: "hidden" });
  await narrow();
  await stopwatch.choice.selectOption("Only when");
  assert.equal(await stopwatch.list.inputValue(), "");
  await stopwatch.press("Everything except documentation").click();
  assert.equal(await stopwatch.list.inputValue(), everythingElse);
  await stopwatch.lines.fill("5");
  await stopwatch.press("Save").click();
  await page.getByText("Choice saved").waitFor();
  await stopwatch.says(
    "It reviews only when more than documentation changed and at least 5 lines changed.",
  );
  assert(await fits(map));
  await wide();
  // Without the first one, another one always reviews.
  await button("Remove Taster").click();
  await stopwatch.says("Stopwatch always reviews");
  assert(await stopwatch.choice.isDisabled());
  await map
    .getByRole("combobox", { name: "Add a bot to “A pull request opens”" })
    .selectOption("Taster");
  await taster.choice.waitFor();
  // The order does not matter for the choice, only who comes first.
  assert(await stopwatch.choice.isDisabled());

  // One task can want every review.
  await tab();
  const form = async (title) => {
    await tabs.getByText("Tasks").click();
    await map.getByText(title).click();
    await openMore();
    await newAgent.click();
    await pickBot("Cook");
    await demo.withoutDesign();
  };
  await form("Scale a recipe for more people");
  const always = dialog.getByLabel("Always for this task");
  await dialog
    .getByText("Stopwatch reviews only when more than documentation changed.")
    .waitFor();
  assert.equal(await always.isChecked(), false);
  // Alone, it always reviews.
  const wanted = dialog.getByRole("group", { name: "Reviewers for this task" });
  await wanted.getByLabel("Taster").uncheck();
  assert.equal(await always.count(), 0);
  await wanted.getByLabel("Taster").check();
  await always.check();
  await views("one-task", dialog, always);
  // A plan keeps it.
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await button("Plan Cook").click();
  const change = dialog.getByRole("button", { name: /^Change/ });
  await change.first().click();
  await always.waitFor();
  assert(await always.isChecked());
  await page.keyboard.press("Escape");
});

// A reviewer that was skipped, and that the owner starts anyway.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, openLine } = demo;
  const views = areaViewsOf(demo);
  const steps = dialog.getByRole("region", { name: "Steps" });
  const line = steps.locator("ol > li").filter({ hasText: "Stopwatch" });
  const task = "projects/recipes/tasks/example%2Frecipes%2342";
  const go = (hash) =>
    page.evaluate((value) => {
      location.hash = value;
    }, hash);
  await go(task);
  await openLine("Steps");
  await line.getByText("Skipped: only documentation changed").waitFor();
  await views("skipped", dialog, line);
  await button("Start it anyway: Stopwatch").click();
  await line.getByText("Skipped").waitFor({ state: "detached" });
  // It takes a place, like the others, and none is free.
  await line.getByText("Waiting for room", { exact: true }).waitFor();
  // The button is gone, and the focus stays on the line that had it.
  await dialog.locator("[data-line=steps] > summary:focus").waitFor();
  for (const [at, label] of [
    ["settings", "No limit"],
    ["projects/recipes/workflow", "6"],
  ]) {
    await go(at);
    const limit = map.getByLabel("Agents at the same time");
    await limit.selectOption({ label });
    await page.getByText("Limit saved").waitFor();
  }
  await go(task);
  await openLine("Steps");
  await line.getByText("Working", { exact: true }).waitFor();
  await views("started-anyway", dialog, line);
  await later(line.getByText("Done", { exact: true }), { within: 12_000 });
  await views("reviewed-anyway", dialog, line);
});

// What Ducky could not read. The owner can save without the number.
await prove(async (tools) => {
  const { page, base, shot } = tools;
  const { at } = parts(page);
  const root = "/work/app";
  const id = "11111111-1111-4111-8111-111111111111";
  const [first, second] = ["First", "Second"].map((name) =>
    bot(root, name, { kind: "reviewer", comments: true }),
  );
  const saved = {
    ...{ sourceId: root, on: true, openPR: false },
    ...{ review: [first.id, second.id], fix: "author" },
  };
  const server = {};
  const overview = {
    ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
    ...{ csrf: "proof", bots: [first, second] },
    projects: [
      withServices({
        ...{ id, name: "Backlog", repository: "example/app", sourceId: root },
        ...{ workspaceId: root, workspaceName: "Base" },
        tasks: { tracker: "github" },
      }),
    ],
    workflows: { saved: [saved], runs: [] },
    sources: [
      {
        ...{ id: root, name: "App", repository: "example/app" },
        ...{ orchestrators: ["paseo"], canStart: true },
        ...{ workspaceCount: 1, workspaces: [{ id: root, name: "Base" }] },
      },
    ],
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") {
      const { type, rule, ...at } = request.postDataJSON();
      assert.equal(type, "rule");
      if (server.refused)
        return route.fulfill({ status: 409, json: { error: server.refused } });
      overview.workflows.rules = [{ ...at, ...rule }];
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname.endsWith("/merged")) {
      await server.wait;
      return server.merged
        ? route.fulfill({ json: server.merged })
        : route.fulfill({ status: 502, json: { error: "GitHub is away." } });
    }
    return route.fulfill({ json: overview });
  });
  let answer;
  server.wait = new Promise((resolve) => (answer = resolve));
  await page.goto(base + "/#projects/" + id + "/workflow");
  const { choice, list, says, press } = at("Second");
  await choice.selectOption("Only when");
  await says("Reading the last merged pull requests…");
  answer();
  await says("GitHub is away. You can still save.");
  await list.fill("server/");
  assert(await press("Save").isEnabled());
  await press("Retry").scrollIntoViewIfNeeded();
  await shot("not-read");
  const file = (path, more) => ({ path, status: "changed", lines: 4, ...more });
  server.merged = {
    pulls: [
      { number: 3, files: [file("server/app.ts", { status: "removed" })] },
      { number: 2, files: [file("docs/a.md")], partial: true },
      { number: 1, files: [file("docs/a.md"), file("page/b.ts")] },
    ],
  };
  await press("Retry").click();
  await says("It would have skipped 1 of the last 3 merged pull requests.");
  await says("Ducky could not read every file of 1 of them");
  await says("page/b.ts");
  // A refused change keeps what was written.
  server.refused = "This bot does not review in this project any more.";
  await press("Save").click();
  await says(server.refused);
  assert.equal(await list.inputValue(), "server/");
  server.refused = undefined;
  await press("Save").click();
  await says("It reviews only when a changed file is in its list.");
  assert.deepEqual(overview.workflows.rules, [
    { sourceId: root, botId: second.id, files: ["server/"] },
  ]);

  server.merged = { pulls: [] };
  await page.reload();
  await press("Change when it reviews").click();
  await says("This project has no merged pull request yet");
});
