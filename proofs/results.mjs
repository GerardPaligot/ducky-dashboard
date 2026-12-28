import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";

// The task with its costs and its results open.
const taskAt = (project, id) =>
  `projects/${project}/tasks/${encodeURIComponent(id)}/costs`;

const parts = ({ page, map, dialog }) => ({
  table: map.getByRole("region", { name: "Results of the reviewers" }),
  work: map.getByRole("region", { name: "How the work goes" }),
  results: dialog.getByRole("region", { name: "Results", exact: true }),
  caused: dialog.getByRole("region", { name: "Caused by" }),
  goTo: (address) =>
    page.evaluate((value) => {
      location.hash = value;
    }, address),
  async close() {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  },
});

// The bots: the table, the file and the panel of one.
await proveDemo(async (demo) => {
  const { page, map, dialog, tabs, narrow, wide, fits, shot } = demo;
  const { table, goTo, close } = parts(demo);
  const views = areaViewsOf(demo);
  const period = (area, name) => area.getByRole("button", { name });

  await goTo("projects/plants");
  await tabs.getByRole("button", { name: "Team" }).click();
  const row = (name) =>
    table
      .getByRole("row")
      .filter({ has: page.getByText(name, { exact: true }) });
  const few = table.getByText("Not enough data");
  await row("Beetle").waitFor();
  assert.equal(await few.count(), 3);
  assert.doesNotMatch(await row("Robin").innerText(), /Not enough data/);
  assert.match(await row("Turtle").innerText(), /Not enough data\s+\d+\s/);
  // Nobody could read what one of its reviews used.
  assert.match(await row("Robin").innerText(), /At least \$/);
  assert.match(await row("Beetle").innerText(), /\$[\d.]+\s+\$[\d.]+\s+1$/);
  assert.doesNotMatch(await table.innerText(), /%|NaN|Invalid/);
  await views("table", map, table);

  // The table moves in its own box on a phone, with the keyboard, and keeps the names.
  const box = table.getByRole("region", { name: "Table of the reviewers" });
  await narrow();
  assert.equal(await fits(box), false);
  await box.focus();
  await page.keyboard.press("End");
  await page.keyboard.down("ArrowRight");
  await page.clock.runFor(500);
  await page.keyboard.up("ArrowRight");
  await page.waitForFunction(
    (el) => el.scrollLeft > 0,
    await box.elementHandle(),
  );
  const edge = await box.boundingBox();
  const name = await row("Beetle").getByRole("button").first().boundingBox();
  assert(name.x >= edge.x && name.x < edge.x + 20);
  assert(await fits(map));
  await shot("table-moved-phone");
  await wide();

  // A bot that was deleted keeps its results, and a longer period has enough of them.
  await period(table, "Last 90 days").focus();
  await page.keyboard.press("Enter");
  await few.nth(1).waitFor({ state: "detached" });
  assert.doesNotMatch(await row("Mole").innerText(), /Not enough data/);
  await row("Mole").getByRole("button", { name: "Mole" }).click();
  await dialog.getByText("This bot was deleted. Its results stay.").waitFor();
  await period(dialog, "Everything").click();
  await dialog.getByText("32 reviewed pull requests").waitFor();
  await views("deleted-bot", dialog);
  await close();

  // The findings that nobody signed open under the table.
  const orphans = table
    .getByRole("row")
    .filter({ hasText: "Unknown bot" })
    .getByRole("button", { name: /Refused/ });
  await orphans.focus();
  await page.keyboard.press("Enter");
  const list = table.getByRole("list", { name: "Refused" });
  const count = Number(await orphans.innerText());
  assert.equal(await list.getByRole("listitem").count(), count);
  assert.equal(await orphans.getAttribute("aria-expanded"), "true");
  await views("table-findings", map, list);

  // The file has a line for each record, and no text of a finding.
  const wanted = page.waitForEvent("download");
  await table.getByRole("button", { name: "Export CSV" }).click();
  const file = await wanted;
  assert.equal(file.suggestedFilename(), "results-plants.csv");
  const lines = (await readFile(await file.path(), "utf8")).split("\r\n");
  assert.match(lines[0], /^record,id,bot,/);
  for (const record of ["step", "finding", "pull", "task", "problem"])
    assert(
      lines.some((line) => line.startsWith(record + ",")),
      record,
    );
  assert(lines.some((l) => l.startsWith("finding,") && l.includes(",Mole,")));

  // The panel of a bot, with the keyboard.
  await row("Beetle").getByRole("button", { name: "Beetle" }).focus();
  await page.keyboard.press("Enter");
  const tab = (name) => dialog.getByRole("tab", { name });
  const reviewed = dialog.getByText(/^\d+ reviewed pull requests/);
  await reviewed.waitFor();
  assert.equal(await tab("Results").getAttribute("aria-selected"), "true");
  await tab("Results").focus();
  await page.keyboard.press("ArrowLeft");
  await dialog.getByRole("button", { name: "Change" }).waitFor();
  await page.keyboard.press("ArrowRight");
  const month = await reviewed.innerText();
  await views("bot", dialog);
  const bugs = dialog.getByRole("button", { name: /^\d+, Real bug$/ });
  const found = dialog.getByRole("list", { name: "Real bug" });
  await bugs.focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await found.getByRole("listitem").count(),
    Number(await bugs.innerText()),
  );
  const link = found.getByRole("link").first();
  assert.equal(
    await link.getAttribute("href"),
    "https://github.com/example/plants/pull/99#discussion_r9901",
  );
  assert.match(
    await found.getByRole("listitem").first().innerText(),
    /#99\s+Real bug · Fixed\s+.* · 34 lines changed · The same commit fixes 2 other findings/,
  );
  await views("bot-findings", dialog, found);
  await dialog.getByText("Problems found after a merge").waitFor();
  await dialog.getByText("caused the problem of #56").waitFor();
  await period(dialog, "Last 90 days").click();
  assert.notEqual(await reviewed.innerText(), month);
  // The results before and after its instructions changed.
  const versions = dialog.getByRole("combobox", { name: /^Instructions/ });
  assert.equal(await versions.locator("option").count(), 3);
  const numbers = new Set();
  for (const index of [0, 1, 2]) {
    await versions.selectOption({ index });
    numbers.add(await reviewed.innerText());
  }
  assert.equal(numbers.size, 3);
  await close();

  // Below 20, the numbers can still be read. It says why some reviews did not start.
  await period(table, "Last 30 days").click();
  await row("Rabbit").getByRole("button", { name: "Rabbit" }).click();
  await dialog.getByText("Not enough data").waitFor();
  const ends = dialog.locator("section").filter({ hasText: "How its steps" });
  assert.match(
    await ends.innerText(),
    /Finished\s+6\s+Skipped\s+6\s+6 × only 6 lines changed, and it starts at 20\s+Did not start\s+1\s+1 × Choose a Claude account/,
  );
  await views("bot-few", dialog, ends);
  await close();

  // One that only writes code has no findings.
  await map.locator(".row.bot").filter({ hasText: "Gardener" }).click();
  await tab("Results").click();
  await dialog.getByText("Median time of work").waitFor();
  assert.doesNotMatch(
    await dialog.getByRole("tabpanel", { name: "Results" }).innerText(),
    /Finding|real bug/i,
  );
  await views("bot-author", dialog);
  await close();

  // A project where nothing is recorded yet.
  await goTo("projects/notes");
  await tabs.getByRole("button", { name: "Team" }).click();
  await table.getByText("No review is recorded yet.").waitFor();
  await views("table-empty", map, table);
  await tabs.getByRole("button", { name: "Results" }).click();
  const { work } = parts(demo);
  await work.getByText("Not enough data").waitFor();
  assert.doesNotMatch(await work.innerText(), /30 days before\s/);
  await views("work-empty", map, work);
  await goTo(taskAt("notes", "example/notes#12"));
  const { results } = parts(demo);
  await results
    .getByText("Ducky has nothing recorded for this task.")
    .waitFor();
  await views("task-empty", dialog, results);
});

// A task: its rounds, its findings and what the owner says about them. Then the project.
await proveDemo(async (demo) => {
  const { page, map, dialog } = demo;
  const { work, results, caused, goTo, close } = parts(demo);
  const views = areaViewsOf(demo);

  await goTo(taskAt("plants", "example/plants#87"));
  await results.getByText("They waited 38 min.").waitFor();
  assert.match(await results.innerText(), /Commits that failed in CI\s+1/);

  await goTo(taskAt("plants", "example/plants#89"));
  const list = results.getByRole("list", { name: "Problems" });
  const problems = list.locator(":scope > li");
  await problems.first().waitFor();
  assert.equal(await problems.count(), 5);
  const shared = problems.filter({ hasText: "Beetle" }).filter({
    hasText: "Robin",
  });
  assert.equal(await shared.count(), 1);
  assert.match(await problems.first().innerText(), /Unknown bot · Refused/);
  await views("task", dialog, results);
  await views("task-problems", dialog, shared);

  // The keyboard corrects the importance, for both bots.
  const value = shared.getByRole("combobox", { name: /^Importance/ });
  assert.equal(await value.inputValue(), "bug");
  await value.focus();
  await page.keyboard.press("N");
  await page.getByText("Your choice is saved").waitFor();
  assert.equal(await value.inputValue(), "none");
  await shared.getByText("Your choice").waitFor();
  assert(await value.evaluate((el) => el === document.activeElement));

  // One is about another problem, then about the same one again. The focus follows it.
  const twin = shared.getByRole("combobox", { name: /^Group of finding 2/ });
  await twin.selectOption({ label: "A problem of its own" });
  await later(shared, { state: "hidden" });
  assert.equal(await problems.count(), 6);
  const group = list.locator('[data-finding="9902"]');
  await group.focus();
  const target = await group
    .locator("option")
    .filter({ hasText: /Problem 2 · No value/ })
    .getAttribute("value");
  await group.selectOption(target);
  await shared.waitFor();
  assert.equal(await problems.count(), 5);
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset.finding),
    "9902",
  );
  await views("task-corrected", dialog, shared);

  // Who caused it. Nothing is recorded before a choice.
  const quiet = caused.getByRole("button", {
    name: "Did a pull request cause this problem?",
  });
  await quiet.focus();
  await page.keyboard.press("Enter");
  const offered = caused.getByRole("list", { name: "Suggested pull requests" });
  await offered.waitFor();
  assert.deepEqual(
    await offered.getByRole("listitem").getByRole("link").allInnerTexts(),
    ["#41", "#33", "#18"],
  );
  const number = caused.getByRole("textbox", { name: "Another pull request" });
  const save = caused.getByRole("button", { name: "Save" });
  await number.fill("some");
  await caused.getByText("Enter the number of a pull request").waitFor();
  assert(await save.isDisabled());
  await number.fill("99");
  await caused.getByText("This is the pull request that repairs").waitFor();
  await views("cause", dialog, caused);
  await caused.getByRole("button", { name: "Choose #33" }).click();
  const change = caused.getByRole("button", { name: "Change" });
  await change.waitFor();
  assert.match(await caused.innerText(), /#33/);
  assert(await change.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  await number.fill("#27");
  await page.keyboard.press("Enter");
  await caused.getByRole("link", { name: "#27" }).waitFor();
  await views("cause-chosen", dialog, caused);
  await close();

  // The panel of its pull request shows the same one, and can remove it.
  const tabs = map.locator(".project-tabs");
  await tabs.getByRole("button", { name: "Code" }).click();
  await map.locator(".pull").filter({ hasText: "#99" }).click();
  await caused.getByRole("link", { name: "#27" }).waitFor();
  await caused.getByRole("button", { name: "Remove" }).click();
  await quiet.waitFor();
  await close();

  // The project, in a tab of its own.
  assert.equal(await work.count(), 0);
  await tabs.getByRole("button", { name: "Results" }).focus();
  await page.keyboard.press("Enter");
  await work.getByRole("table").waitFor();
  assert.deepEqual(await work.getByRole("columnheader").allInnerTexts(), [
    "Last 30 days",
    "30 days before",
  ]);
  assert.match(
    await work.innerText(),
    /without a return\s+18 of 26\s+16 of 25/,
  );
  assert.equal(await work.getByText("Not enough data").count(), 0);
  await views("work", map, work);

  // The title of this one says that it repairs something.
  await goTo(taskAt("browser", "1000"));
  await caused.getByText("This seems to repair something.").waitFor();
  assert.equal(await offered.count(), 0);
  await views("cause-repair", dialog, caused);
});

// Outside the demo: what loads, what fails, and what the page sends.
await prove(async (demo) => {
  const { page, map, dialog, base, button, fits, narrow, shot } = demo;
  const { openLine } = demo;
  const { work, results, caused, goTo, close } = parts(demo);
  const { projectId, synthetic, scoped } = await answerProject(page);
  const [builder] = synthetic.bots;
  const at = new Date().toISOString();
  const step = crypto.randomUUID();
  const waited = { place: 0, ci: 0, you: 0 };
  const recorded = {
    ...{ since: at, repository: "example/android" },
    steps: [
      {
        ...{ id: step, projectId, taskId: "123", pull: 42, waited, asked: 0 },
        ...{ botId: builder.id, use: "reviewer", startedAt: at, endedAt: at },
        ...{ end: "finished", findings: "known", cost: {} },
      },
    ],
    findings: [
      {
        ...{ id: "7", pull: 42, stepId: step, at, fate: "open" },
        url: "https://github.com/example/android/pull/42#discussion_r7",
      },
    ],
    ...{ pulls: [], works: [], causes: [] },
  };
  scoped.tasks[1].title = "Fix the example";
  let answer;
  let refusal;
  let suggested;
  let asked = 0;
  let reads = 0;
  const posts = [];
  await page.route("**/api/results*", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      posts.push(request.postDataJSON());
      return route.fulfill(
        refusal
          ? { status: 409, json: { error: refusal } }
          : { json: { ok: true } },
      );
    }
    reads++;
    const json = await answer;
    return route.fulfill(
      json ? { json } : { status: 500, json: { error: "It did not work." } },
    );
  });
  await page.route("**/api/results/suspects*", (route) => {
    asked++;
    assert.match(route.request().url(), /pull=42$/);
    return route.fulfill(
      suggested
        ? { json: suggested }
        : { status: 409, json: { error: "This checkout does not have #42." } },
    );
  });

  // The task loads, and its panel does not wait. Then it fails, then it answers.
  const { promise, resolve } = Promise.withResolvers();
  answer = promise;
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await dialog.getByRole("heading", { name: "Cost and results" }).waitFor();
  assert.equal(reads, 0);
  await openLine("Cost and results");
  await results.getByText("Reading the results…").waitFor();
  await dialog.getByRole("heading", { name: "Pull requests" }).waitFor();
  resolve();
  const alert = results.getByRole("alert");
  await alert.getByText("It did not work.").waitFor();
  await shot("live-failed");
  answer = recorded;
  await alert.getByRole("button", { name: "Retry" }).click();
  const value = results.getByRole("combobox", { name: /^Importance/ });
  await value.waitFor();
  assert.equal(await alert.count(), 0);

  // A refusal keeps the old value, and says why.
  refusal = "Refresh the page, then choose again.";
  await value.selectOption("bug");
  await alert.getByText(refusal).waitFor();
  assert.equal(await value.inputValue(), "");
  refusal = undefined;
  recorded.findings[0].importance = "bug";
  await value.selectOption("bug");
  await alert.waitFor({ state: "detached" });
  assert.equal(await value.inputValue(), "bug");
  const judged = {
    ...{ type: "judge", projectId, pull: 42, id: "7", importance: "bug" },
  };
  assert.deepEqual(posts.splice(0), [judged, judged]);

  // Ducky looks for the lines only when the owner opens the choice.
  await caused.getByText("This seems to repair something.").waitFor();
  assert.equal(asked, 0);
  await caused.getByRole("button", { name: "Choose the pull request" }).click();
  await caused.getByText("This checkout does not have #42.").waitFor();
  suggested = { pulls: [] };
  await caused.getByRole("button", { name: "Retry" }).click();
  await caused.getByText("Ducky found no pull request").waitFor();
  await shot("live-no-suspect");
  assert.deepEqual(posts, []);
  const item = { taskId: "123" };
  recorded.causes = [{ projectId, item, cause: 8, at }];
  await caused.getByRole("textbox").fill("8");
  await caused.getByRole("button", { name: "Save" }).click();
  await caused.getByRole("link", { name: "#8" }).waitFor();
  recorded.causes = [];
  await caused.getByRole("button", { name: "Remove" }).click();
  await caused.getByText("This seems to repair something.").waitFor();
  const cause = { type: "cause", projectId, item };
  assert.deepEqual(posts, [{ ...cause, cause: 8 }, cause]);
  await close();

  // An unknown cost is never 0, and a short time gives no comparison.
  await map
    .locator(".project-tabs")
    .getByRole("button", { name: "Team" })
    .click();
  const row = map.getByRole("row").filter({ hasText: "Builder" });
  await row.getByText("Not enough data").waitFor();
  assert.match(await row.innerText(), /Unknown\s+Unknown\s+0$/);
  assert.doesNotMatch(await row.innerText(), /\$/);
  await narrow();
  assert(await fits(map));
  await shot("live-table-phone");

  // The page of the project asks nothing about it before its tab opens.
  await goTo("projects/" + projectId);
  await page.reload();
  const tab = map.locator(".project-tabs").getByRole("button", {
    name: "Results",
  });
  await tab.waitFor();
  answer = undefined;
  reads = 0;
  const refreshed = page.waitForResponse(/\/api\/projects\/[^/]+$/);
  await button("Refresh").click();
  await refreshed;
  assert.equal(reads, 0);
  await tab.click();
  await work.getByRole("alert").getByText("It did not work.").waitFor();
  answer = recorded;
  await work.getByRole("button", { name: "Retry" }).click();
  await work.getByText("Not enough data").waitFor();
  await shot("live-work-phone");
});
