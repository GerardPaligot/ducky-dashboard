import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { isFocused, press as reach, teamOf } from "./lib/team.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The Architect reviews the architecture, the simplicity and the documentation. A workflow
// where other bots also do that says so, and one click takes them out of its reviews.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, tabs } = demo;
  const { narrow, wide, fits, openLine } = demo;
  const { answer, bot, closed, effect, question, toast } = teamOf(demo);
  const views = areaViewsOf(demo);
  const review = workflowIn(page).line("Review");
  const covered = map.locator(".covered-parts");
  // The line is above the bots that were just chosen.
  const press = (at) => reach(at, { go: "Shift+Tab" });
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const create = async (kind, name, asks) => {
    await button("New bot").click();
    await field("Kind").selectOption(kind);
    await dialog.getByLabel("Name").fill(name);
    await button("Create bot").click();
    if (asks) await answer("Update 2 projects").click();
    await closed();
    await bot(name).waitFor();
  };
  // Puts a bot in the reviews, or takes it out.
  const choose = async (name, asks) => {
    const option = review.bot(name);
    const before = await option.getAttribute("aria-pressed");
    await option.click();
    if (asks) {
      await answer("Update 1 project").click();
      await closed();
    }
    await review.area
      .locator(`.bot-option[aria-pressed=${before !== "true"}] > b`)
      .getByText(name, { exact: true })
      .waitFor();
  };
  const reviewers = () => review.chosen().allTextContents();
  const line = (architect, parts) =>
    covered.getByText(`${architect} now also reviews ${parts}.`).waitFor();

  // One project. The line comes with the first bot that has a part of the Architect.
  await visit("projects/recipes");
  await tabs.getByText("Team").click();
  await create("simplifier", "Trimmer");
  await create("documenter", "Scribe");
  await tabs.getByText("Workflow").click();
  await review.open();
  const others = await reviewers();
  await choose("Trimmer");
  // Without an Architect, nothing is said.
  assert.equal(await covered.count(), 0);
  await choose("Inspector");
  await line("Inspector", "simplicity");
  await button("Take Trimmer out of the reviews").waitFor();
  await choose("Scribe");
  await line("Inspector", "simplicity and documentation");
  await views("line", map, covered);
  await narrow();
  assert(await fits(map));
  await wide();
  await press(button("Take Trimmer and Scribe out of the reviews"));
  await covered.waitFor({ state: "detached" });
  await toast.getByText("Workflow saved").waitFor();
  assert(await isFocused(review.summary));
  assert.deepEqual(await reviewers(), [...others, "Inspector"]);
  // Its Architect also reviews a task without a design now.
  assert.equal(
    await review.area.getByText("Only for a task with a design.").count(),
    0,
  );
  await tabs.getByText("Team").click();
  for (const name of ["Trimmer", "Scribe"]) await bot(name).waitFor();

  // My team asks before the projects that follow it change too. Its Sage is a
  // Documenter.
  await visit("my-team");
  await create("simplifier", "Trimmer", true);
  await create("architect", "Planner", true);
  await review.open();
  await choose("Keeper", true);
  for (const name of ["Planner", "Trimmer", "Sage"]) await choose(name, true);
  await line("Planner", "simplicity and documentation");
  await views("team-line", map, covered);
  await press(button("Take Trimmer and Sage out of the reviews"));
  await effect("Poems").waitFor();
  await answer("Cancel").click();
  await question.waitFor({ state: "hidden" });
  await line("Planner", "simplicity and documentation");
  await press(button("Take Trimmer and Sage out of the reviews"));
  await answer("Update 1 project").click();
  await closed();
  await covered.waitFor({ state: "detached" });
  assert.deepEqual(await reviewers(), ["Reader", "Planner"]);
  await page.evaluate(() => (location.hash = "projects/poems"));
  await tabs.getByText("Workflow").click();
  await review.open();
  assert.deepEqual(await reviewers(), ["Reader", "Planner"]);
  assert.equal(await covered.count(), 0);

  // A finding in each part, and what the report says about each one.
  const found = dialog.getByRole("region", { name: "Findings in Ducky" });
  const reports = dialog.getByRole("region", { name: "Reports", exact: true });
  for (const phone of [false, true]) {
    if (phone) await narrow();
    await visit("projects/songs/tasks/example%2Fsongs%2368");
    await openLine("Review comments");
    for (const [part, text] of [
      ["Architecture", "both decide when a link ends"],
      ["Simplicity", "Remove copyText"],
      ["Documentation", "still says that a link never ends"],
    ])
      await found
        .getByRole("listitem")
        .filter({ hasText: text })
        .getByText(part, { exact: true })
        .waitFor();
    assert(await fits(dialog));
    if (!phone) await views("findings", dialog, found);
    await openLine("Reports");
    await reports.locator("summary").first().focus();
    await page.keyboard.press("Enter");
    await reports.getByText("Architecture", { exact: true }).waitFor();
    await reports.getByText("2 more left out").waitFor();
    assert(await fits(dialog));
    if (!phone) await views("report", dialog, reports);
  }
  await wide();

  // What the Architect brought, by part. The older findings have none.
  await visit("projects/plants");
  await tabs.getByText("Results").click();
  const brought = map.getByRole("region", {
    name: "Comments of each reviewer",
  });
  const parts = brought.locator("tr.part-row");
  await parts.first().waitFor();
  assert.deepEqual(await parts.locator("th").allTextContents(), [
    ...["Architecture", "Simplicity", "Documentation", "Without a part"],
  ]);
  const count = async (row) =>
    Number(await row.locator("td").nth(1).innerText());
  const own = brought.locator("tbody tr").filter({ hasText: "Turtle" });
  const each = await Promise.all((await parts.all()).map(count));
  assert.equal(
    each.reduce((sum, n) => sum + n, 0),
    await count(own),
  );
  await views("brought", map, brought);
  await parts.nth(1).getByRole("button").first().click();
  await map.getByRole("heading", { name: /Turtle · Simplicity/ }).waitFor();
});
