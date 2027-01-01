import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";
import { areaViewsOf } from "./lib/views.mjs";

// The demo has one bot with a job of its owner. One of its starts waits for an answer.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, tabs } = demo;
  const { area, enter, focused } = partsOf(demo);
  const views = areaViewsOf(demo);
  const rows = map.locator(".row.bot");
  const says = (text) => dialog.getByText(text).first().waitFor();
  const project = async (id, tab) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id);
    if (tab) await tabs.getByText(tab).click();
  };
  const press = (name) =>
    enter(dialog.getByRole("button", { name, exact: true }));
  const starts = dialog.getByRole("list", { name: "Last starts" });
  const when = dialog.getByLabel(/^When it starts/);
  const what = dialog.getByLabel("What it does");
  const startIt = dialog.getByRole("region", { name: "Start it now" });

  // Needs you shows the start that asks, and its answer needs no dialog.
  await project("letters");
  const asked = area("Needs you").locator(".session", { hasText: "Sorter" });
  await asked.getByText("Start · Asks you").waitFor();
  await asked.getByText("The new task names no goal.").waitFor();
  await enter(asked.locator(".attention"));
  await says("When a new task has no clear goal.");
  // They come with a request of their own.
  await starts.getByRole("listitem").first().waitFor();
  assert.equal(await starts.getByRole("listitem").count(), 3);
  const refusals = dialog.getByRole("list", { name: "When it did not start" });
  assert.equal(await refusals.getByRole("listitem").count(), 2);
  await views("page", dialog);

  // Try it starts nothing.
  await press("Try it");
  await says("The Chief of Staff reads the last 7 days.");
  await says("It would start once.");
  assert.equal(await starts.getByRole("listitem").count(), 3);

  await press("Pause");
  await focused(button("Resume"));
  await press("Resume");
  await focused(button("Pause"));

  // A click on a task that is closed says so first.
  await startIt.getByText("Choose what it works on.").waitFor();
  const task = startIt.getByLabel("A task");
  await task.selectOption("another");
  await startIt.getByLabel("Its number or its link").fill("nothing");
  await startIt.getByText("Choose what it works on.").waitFor();
  await startIt.getByLabel("Its number or its link").fill("#40");
  const closed = "This task is closed. The bot starts anyway,";
  await startIt.getByText(closed).waitFor();
  await task.selectOption({ label: "Count the stamps of a letter" });
  await enter(startIt.getByRole("button", { name: "Start" }));
  await starts.getByText("Working").waitFor();
  assert.equal(await starts.getByRole("listitem").count(), 4);

  // The same start again is refused, with its reason.
  await enter(startIt.getByRole("button", { name: "Start" }));
  await startIt.getByText("did not end yet").waitFor();
  await page.keyboard.press("Escape");

  // The answer of the owner, beside the start.
  await enter(asked.getByRole("button", { name: /^Don’t start/ }));
  await asked.waitFor({ state: "detached" });

  // A new one. It only reads, and asks before each start.
  await tabs.getByText("Team").click();
  await rows.getByText("Sorter").waitFor();
  await enter(button("New bot"));
  await field("Kind").selectOption("own-job");
  assert.equal(await dialog.getByLabel("Name").inputValue(), "Specialist");
  assert.equal(await dialog.getByLabel(/^Instructions of/).count(), 0);
  assert.equal(await field("What it may do").inputValue(), "read");
  assert(await dialog.getByLabel("Ask me before each start").isChecked());
  const most = dialog.getByLabel("Starts in one day at most");
  assert.equal(await most.inputValue(), "5");
  await says("Write what it does, or choose a skill.");
  assert(await button("Create bot").isDisabled());

  // A skill gives its sentence, only to an empty field.
  const job = field("Its job");
  await job.selectOption("check-translations");
  assert.equal(await when.inputValue(), "When a pull request was merged.");
  assert.equal(await what.count(), 0);
  // The one of another skill takes its place, and what the owner wrote stays.
  await job.selectOption("sort-tasks");
  assert.equal(await when.inputValue(), "When a task is new or closed.");
  await when.fill("When a task is new.");
  await job.selectOption("");
  await job.selectOption("check-translations");
  assert.equal(await when.inputValue(), "When a task is new.");
  await job.selectOption("");
  await what.fill("Say which part of the app the task is about.");
  await most.fill("51");
  await says("Choose 1 to 50 starts in one day.");
  await most.fill("3");
  await press("Try it");
  await says("It would start once.");
  await when.fill("When a task is new or blocked.");
  await says("This answer is about the older text.");
  await field("What it may do").selectOption("code");
  await says("on a branch of its own");
  await views("form", dialog);

  // An event of a script is about the whole project.
  const about = field("What each start is about");
  await about.selectOption("project");
  const asks = dialog.getByLabel("Ask me before each start");
  const scripts = dialog.getByText("It always asks you after an event");
  if (!(await asks.isChecked())) await scripts.waitFor();
  await asks.setChecked(false);
  await scripts.waitFor();
  await press("Try it");
  await says("A script said that a deployment failed.");
  await says("deploy.failed");
  await views("script", dialog);
  await asks.setChecked(true);
  await scripts.waitFor({ state: "detached" });
  await about.selectOption("task");
  await press("Create bot");
  await enter(rows.filter({ hasText: "Specialist" }));
  await says("When a task is new or blocked.");
  await says("Can change code · Asks you before each start");
  await says("3 starts in one day at most");
  await says("It did not start yet.");
  await page.keyboard.press("Escape");

  // Without a Chief of Staff, the form can create one, and keeps what the owner wrote.
  await project("notes", "Team");
  await enter(button("New bot"));
  await field("Kind").selectOption("own-job");
  await what.fill("Read the failed run.");
  await when.fill("When CI fails.");
  await says("Nobody can read this sentence");
  await views("nobody", dialog);
  const create = button("Create a Chief of Staff");
  await press("Create a Chief of Staff");
  await focused(dialog.locator("input:visible").first());
  await enter(dialog.locator("button:visible", { hasText: "Cancel" }));
  await focused(create);
  await press("Create a Chief of Staff");
  const chief = dialog.locator("fieldset:visible").first();
  await chief.getByRole("button", { name: "Create bot" }).click();
  await create.waitFor({ state: "detached" });
  await focused(when);
  assert.equal(await what.inputValue(), "Read the failed run.");
  await press("Create bot");
  await rows.getByText("Specialist").waitFor();

  // While planned starts are paused, a click waits too.
  await button("Agents").click();
  await page.getByRole("switch", { name: /Start planned agents/ }).click();
  await page.getByText("Paused", { exact: true }).waitFor();
  await page.evaluate(() => {
    location.hash = "projects/letters";
  });
  await enter(asked.locator(".attention"));
  await startIt.getByText(/^Planned starts are paused/).waitFor();
  await task.selectOption({ label: "Print a letter (closed)" });
  await enter(startIt.getByRole("button", { name: "Start" }));
  await starts.getByText("Print a letter").first().waitFor();
  await starts.getByText(/^Planned starts are paused/).waitFor();
});
