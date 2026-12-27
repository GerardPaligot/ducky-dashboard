import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

const viewsOf =
  ({ page, shot, narrow, wide, fits }) =>
  async (title, area, seen) => {
    const theme = (name) =>
      page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, name);
    await theme("light");
    await shot(title + "-light");
    await theme("dark");
    await shot(title + "-dark");
    await narrow();
    assert(await fits(area), title);
    // The first thing to look at, when it is not at the top.
    await seen?.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(title + "-phone");
    await wide();
  };

// One bot can do several things on a pull request, and each has its own rights.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, dialog, button, pickBot, readPrompt } = demo;
  const { mate } = demo;
  const views = viewsOf(demo);
  const posting = dialog.getByText("Reviews are posted as sample-owner");
  const work = (name) =>
    dialog
      .getByRole("group", { name: /^What does / })
      .getByRole("radio", { name: new RegExp("^" + name) });
  const place = (text) =>
    dialog.locator(".place").getByText(text, { exact: true }).waitFor();
  const open = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/browser/tasks/1000");
    await button("Choose a bot").first().click();
  };
  const started = async (name, use) => {
    await button("Start " + name).click();
    await dialog.locator(".launch-actions").waitFor({ state: "detached" });
    await dialog
      .locator(".session", { hasText: "Fix native input focus… · " + name })
      .filter({ hasText: "Working" })
      .locator(".row")
      .first()
      .click();
    await dialog.getByText(`${name} · ${use}`, { exact: true }).waitFor();
  };

  // The place decides who is there. Nobody can only talk about the project here.
  await open();
  assert.equal(await mate("Assistant").count(), 0);
  assert.equal(await mate("Chief of Staff").count(), 0);
  // CI of this pull request failed, and it has no conflict.
  await pickBot("Implementer");
  assert(await work("Fix CI").isChecked());
  await place("Browser · #8431 · Implementer · Fix CI");
  for (const name of ["Fix conflicts", "Address feedback"])
    await work(name).waitFor();

  for (const [name, review, change, reviews, changes] of [
    [
      "Optimizer",
      "Review performance",
      "Improve performance",
      /Give the number in each finding[\s\S]*You may publish one thing/,
      /Reproduce/i,
    ],
    [
      "Documenter",
      "Review the documentation",
      "Update the documentation",
      /documentation[\s\S]*You may publish one thing/,
      /documentation[\s\S]*push/i,
    ],
  ]) {
    await open();
    await pickBot(name);
    // The review is what helps most, and only a review posts.
    assert(await work(review).isChecked());
    await place(`Browser · #8431 · ${name} · ${review}`);
    await posting.waitFor();
    assert.match(await readPrompt(), reviews);
    await views(name.toLowerCase() + "-reviews", dialog, work(review));
    await work(change).check();
    await place(`Browser · #8431 · ${name} · ${change}`);
    assert.equal(await posting.count(), 0);
    const prompt = await readPrompt();
    assert.match(prompt, changes);
    assert.doesNotMatch(prompt, /You may publish one thing/);
    await views(name.toLowerCase() + "-changes", dialog, work(change));
    await started(name, change);
    await views(name.toLowerCase() + "-agent", dialog);
    await open();
    await pickBot(name);
    await started(name, review);
    // On a task without a pull request, no review is offered.
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/browser");
    await tabs.getByText("Tasks").click();
    await map.getByText("Update tracker blocking rules").click();
    await dialog.getByRole("button", { name: "New agent" }).click();
    await pickBot(name);
    assert.equal(await work(review).count(), 0);
  }
  console.log("an Optimizer and a Documenter review or change a pull request");

  // The plan of a change says nothing about reviews, so its bot has only one card, and a
  // review still posts.
  await open();
  await pickBot("Optimizer");
  await work("Improve performance").check();
  await demo.adjust();
  await dialog.getByLabel("Start later").check();
  await demo.field("Start when").selectOption("pr");
  await demo.field("Pull request to wait for").selectOption("8431");
  await button("Plan Optimizer").click();
  await dialog.locator(".launch-actions").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await button("Overview").first().click();
  await map.locator(".row").filter({ hasText: "When #8431" }).click();
  await button("Change").click();
  await mate("Optimizer").waitFor();
  assert.equal(await mate("Optimizer").count(), 1);
  assert(await work("Improve performance").isChecked());
  assert.equal(await posting.count(), 0);
  await work("Review performance").check();
  await posting.waitFor();

  // The update left three bots of one kind. Ducky says how they differ, and deletes none.
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/recipes");
  await tabs.getByText("Bots").click();
  const alike = map.getByRole("region", {
    name: "3 bots of the kind Implementer",
  });
  assert.equal(await alike.getByRole("listitem").count(), 3);
  await alike.getByText("Before the update: Address feedback").waitFor();
  await alike.getByText("Before the update: Fix conflicts").waitFor();
  await alike.getByText("Its instructions").click();
  await alike.getByText("Keep each change small.").waitFor();
  await alike.scrollIntoViewIfNeeded();
  await views("alike", map);
  await alike.getByRole("button", { name: "Delete Mender" }).click();
  await dialog.getByText(/^Delete Mender\?/).waitFor();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "hidden" });
  const two = map.getByRole("region", {
    name: "2 bots of the kind Implementer",
  });
  await two.getByRole("button", { name: "Keep them all" }).click();
  await two.waitFor({ state: "detached" });
  await map.locator(".row.bot").filter({ hasText: "Untangler" }).waitFor();
  await tabs.getByText("Tasks").click();
  await tabs.getByText("Bots").click();
  assert.equal(await map.getByText(/bots of the kind/).count(), 0);
  console.log("several bots of one kind are said once");
});

// A bot that only followed its instructions, outside the demo.
await prove(async (live) => {
  const { page, base, map, tabs, dialog, button } = live;
  const views = viewsOf(live);
  const { synthetic, projectId } = await answerProject(page);
  const gardener = bot("p1", "Gardener", {
    was: "custom",
    instructions: "Remove the flags that nobody uses.",
  });
  synthetic.bots = [gardener, bot("p1", "Reviewer", { kind: "reviewer" })];
  const sent = [];
  await page.route("**/api/bots", (route) => {
    sent.push(route.request().postDataJSON());
    delete gardener.was;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(`${base}/#projects/${projectId}`);
  await tabs.getByText("Bots").click();
  const check = map.getByRole("region", { name: "Check Gardener" });
  await check.getByText(/It is an Implementer now/).waitFor();
  assert.equal(await map.getByText(/bots of the kind/).count(), 0);
  await views("check", map);
  await check.getByRole("button", { name: "Change Gardener" }).click();
  const kind = dialog.getByRole("combobox", { name: "Kind", exact: true });
  assert.equal(await kind.inputValue(), "implementer");
  await button("Cancel").click();
  await check.getByRole("button", { name: "This kind is right" }).click();
  await check.waitFor({ state: "detached" });
  assert.deepEqual(sent, [{ type: "keep", ids: [gardener.id] }]);
  console.log("the owner checks the kind of a bot that only had instructions");
});
