import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const question = "Who chooses the reviewers?";
const need =
  "Weevil reviews only if the Chief of Staff says that it is needed.";

const visitIn =
  ({ page, base }) =>
  async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };

// The setting of a project.
await proveDemo(async (demo) => {
  const { page, map, narrow, wide, fits } = demo;
  const visit = visitIn(demo);
  const views = areaViewsOf(demo);
  const review = workflowIn(page).line("Review");
  const who = review.choice(question);
  const saved = async () => {
    await page
      .locator(".toast")
      .getByText("Workflow saved")
      .or(toast("Choice saved"))
      .waitFor();
    await later(page.locator(".toast"), { state: "hidden" });
  };
  const toast = (text) => page.locator(".toast").getByText(text);

  await visit("projects/plants/workflow");
  await review.open();
  await who.is("Chief of Staff");
  await views("setting", map, who.group);
  // One reviewer always reviews, and the other one only when it is needed.
  const needed = review.area.getByText(
    "Only if the Chief of Staff says that it is needed.",
  );
  assert.equal(await needed.count(), 1);
  await views("reviewers", map, needed);
  // With the keyboard, on a phone.
  await narrow();
  await who.value("All of them").focus();
  await page.keyboard.press("Enter");
  await saved();
  await who.is("All of them");
  assert.equal(await needed.count(), 0);
  await who.value("Chief of Staff").click();
  await saved();
  await who.is("Chief of Staff");
  assert(await fits(map));
  await wide();
  // The closed line says it, unless one reviewer alone always reviews.
  const only = review.summary.getByText("that the Chief of Staff chooses");
  await only.waitFor();
  await review.bot("Weevil").click();
  await only.waitFor({ state: "detached" });

  // Without a Chief of Staff, the page says why nobody can choose it.
  await visit("projects/songs/workflow");
  await review.open();
  await who.is("All of them");
  assert(await who.value("Chief of Staff").isDisabled());
  await review.says(
    "This project has no Chief of Staff, so all the reviewers start.",
  );
  await views("no-chief", map, who.group);

  // My team can always have it, because each project has its own bots.
  await visit("my-team");
  await review.open();
  await who.is("All of them");
  assert(await who.value("Chief of Staff").isEnabled());
  await review.says(
    "A project without a Chief of Staff starts all its reviewers.",
  );
});

// A reviewer that is not needed, and that the owner starts anyway.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, openLine } = demo;
  const visit = visitIn(demo);
  const views = areaViewsOf(demo);
  const steps = dialog.getByRole("region", { name: "Steps" });
  const line = steps.locator("ol > li").filter({ hasText: "Weevil" });
  const go = (hash) =>
    page.evaluate((value) => {
      location.hash = value;
    }, hash);
  const task = "projects/plants/tasks/example%2Fplants%2387";
  await visit("settings");
  await map
    .getByLabel("Agents at the same time")
    .first()
    .selectOption({ label: "No limit" });
  await page.locator(".toast").getByText("Limit saved").waitFor();
  await go(task);
  await openLine("Steps");
  await line.getByText("Not needed", { exact: true }).waitFor();
  await line
    .getByText(
      "The change only removes files, and its tests are about the texts.",
      { exact: true },
    )
    .waitFor();
  assert.equal(await line.getByText("Skipped").count(), 0);
  await views("not-needed", dialog, line);
  await button("Start it anyway: Weevil").click();
  await line.getByText("Not needed").waitFor({ state: "detached" });
  await line.getByText("Working", { exact: true }).waitFor();
  await views("started-anyway", dialog, line);
  await later(line.getByText("Done", { exact: true }), { within: 12_000 });
});

// The step of a plan says it before its agent starts.
await proveDemo(async (demo) => {
  const { page, map, tabs, dialog, button, openLine } = demo;
  const visit = visitIn(demo);
  const planOf = async (number) => {
    await visit("projects/plants/tasks/example%2Fplants%23" + number);
    await openLine("Plan");
    await dialog.getByText(/^Step \d+ of \d+$/).waitFor();
  };
  await planOf(84);
  const says = dialog.getByText(
    "The Chief of Staff can leave out reviewers that the change does not need.",
  );
  await says.waitFor();
  await areaViewsOf(demo)("plan-step", dialog, says);
  // This one was approved with all of them, and the other one already works.
  for (const number of [78, 83]) {
    await planOf(number);
    assert.equal(await says.count(), 0, String(number));
  }
  // Once the Chief of Staff is deleted, neither the card nor the closed line names it.
  await visit("projects/plants/workflow");
  const review = workflowIn(page).line("Review");
  const only = review.summary.getByText("that the Chief of Staff chooses");
  await only.waitFor();
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Chief of Staff" }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "detached" });
  await tabs.getByText("Workflow").click();
  await review.summary.waitFor();
  assert.equal(await only.count(), 0);
  await page.evaluate(() => {
    location.hash = "projects/plants/tasks/example%2Fplants%2384";
  });
  await openLine("Plan");
  await dialog.getByText(/^Step \d+ of \d+$/).waitFor();
  assert.equal(await says.count(), 0);
});

// The form of one task. Only a click on a reviewer makes it a wish of the owner.
await proveDemo(async (demo) => {
  const { page, map, tabs, dialog, button, field, toast } = demo;
  const { adjust, newAgent, openMore, pickBot } = demo;
  const views = areaViewsOf(demo);
  await visitIn(demo)("projects/plants/tasks");
  await tabs.getByText("Tasks").click();
  await map.getByText("Water less in winter").first().click();
  await openMore();
  await newAgent.click();
  await pickBot("Gardener");
  const says = dialog.getByText(need);
  const wanted = dialog.getByRole("group", { name: "Reviewers for this task" });
  const change = dialog.getByRole("button", { name: /^Change/ }).first();
  const planned = async () => {
    await dialog.getByRole("button", { name: "Plan Gardener" }).click();
    await change.click();
    await wanted.waitFor();
  };
  await says.waitFor();
  await views("one-task", dialog, says);
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Start when").selectOption("agent");
  await field("Agent to wait for").selectOption({ index: 1 });
  // The list of the plan is what was on, so nothing was chosen by hand, also after a change.
  await planned();
  await says.waitFor();
  await planned();
  await says.waitFor();
  // Turned on by hand, it always starts, and the plan remembers it.
  await wanted.getByLabel("Weevil").uncheck();
  await wanted.getByLabel("Weevil").check();
  await says.waitFor({ state: "detached" });
  await planned();
  assert(await wanted.getByLabel("Weevil").isChecked());
  assert.equal(await says.count(), 0);
});

// The numbers of the reviewers.
await proveDemo(async (demo) => {
  const { page, map, narrow, wide } = demo;
  const views = areaViewsOf(demo);
  await visitIn(demo)("projects/plants/results");
  const table = map.getByRole("region", { name: "Comments of each reviewer" });
  await table.waitFor();
  const heads = await table.getByRole("columnheader").allInnerTexts();
  const names = ["Left out", "Started later", "Found a bug"];
  assert.deepEqual(heads.slice(-3), names);
  const counts = await table
    .getByRole("row")
    .evaluateAll((rows) =>
      rows
        .slice(1)
        .map((row) => [...row.cells].slice(-3).map((c) => Number(c.innerText))),
    );
  assert(counts.some(([left, late]) => left > late && late > 0));
  assert(counts.every(([left, late, bugs]) => left >= late && late >= bugs));
  await views("numbers", map, table);
  // On a phone, the table moves by itself and the page does not.
  await narrow();
  await table.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
  await table.getByText("Found a bug").scrollIntoViewIfNeeded();
  await demo.shot("numbers-phone-end");
  await wide();
  assert.equal(await page.getByRole("alert").count(), 0);
});
