import assert from "node:assert/strict";
import { folderRepository } from "../services/none/index.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { isFocused } from "./lib/team.mjs";
import { areaViewsOf, contrast, useTheme } from "./lib/views.mjs";

// The chart of the merges of each day, in the results of a project.

const partsOf = ({ page, map }, name) => {
  const chart = map.getByRole("region", { name, exact: true });
  const table = chart.getByRole("table");
  return {
    chart,
    title: chart.getByRole("heading", { level: 3 }),
    places: chart.getByRole("group", { name: "Days" }).getByRole("button"),
    open: chart.locator(".merge-day"),
    period: (days) =>
      map.getByRole("button", { name: `Last ${days} days`, exact: true }),
    goTo: (address) =>
      page.evaluate((value) => {
        location.hash = value;
      }, address),
    // The rows of the table, as [day, merged, with a problem, recorded].
    rows: async () => {
      const texts = await table.getByRole("row").allInnerTexts();
      return texts.slice(1).map((text) => text.split(/\s*\t\s*/));
    },
  };
};

const sum = (rows, column) =>
  rows.reduce((total, row) => total + Number(row[column]), 0);

const press = (page, key) => page.keyboard.press(key);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, narrow, wide, fits, shot } = demo;
  const { chart, title, places, open, period, goTo, rows } = partsOf(
    demo,
    "Merged each day",
  );
  const views = areaViewsOf(demo);
  const figure = map
    .getByRole("region", { name: "How the work goes" })
    .locator("dl > div")
    .filter({ hasText: "Merged tasks" });
  const mergedIn = async () =>
    (await figure.innerText()).match(/tasks\s+(\d+)/)[1];

  await goTo("projects/plants/results");
  await chart.waitFor();

  // The title, the bars and the figure say the same, for each period.
  for (const [days, least, all] of [
    [30, "at least ", 6],
    [7, "", 3],
  ]) {
    await period(days).click();
    const merged = await mergedIn();
    const found = await rows();
    assert.equal(
      await title.innerText(),
      `${merged} merged · ${least}${all} with a problem`,
    );
    assert.equal(sum(found, 1), Number(merged));
    assert.equal(await places.count(), found.length);
    // The period starts at this time of the day, so there is one more place.
    assert.equal(found.length, days + 1);
    const recorded = new Set(found.map((row) => row[3]));
    assert.deepEqual(
      recorded,
      new Set(days === 30 ? ["No", "In part", "Yes"] : ["Yes"]),
    );
    // Only one place is a stop of the key Tab.
    assert.equal(await chart.locator("button[tabindex='0']").count(), 1);
    // The places are equal, and a day with a merge always has a bar.
    const sizes = await places.evaluateAll((all) =>
      all.map((el) => ({
        width: el.getBoundingClientRect().width,
        bar: el.querySelector(".merge-bar")?.getBoundingClientRect().height,
      })),
    );
    const widths = sizes.map(({ width }) => width);
    assert(Math.max(...widths) - Math.min(...widths) < 1);
    sizes.forEach(({ bar }, i) => {
      if (Number(found[i][1])) assert(bar >= 3, found[i].join(" "));
      else assert.equal(bar, undefined);
    });
    await views(`${days}-days`, chart);
    await narrow();
    assert(await fits(map));
    assert(await fits(page.locator("body")));
    await wide();
  }

  // Each day has its date. A phone has room for the Mondays only.
  await period(30).click();
  const dates = chart.locator(".each-date");
  assert.equal(await dates.filter({ visible: true }).count(), 31);
  await narrow();
  assert.equal(await dates.filter({ visible: true }).count(), 0);
  assert(await chart.locator(".monday").filter({ visible: true }).count());
  await wide();

  // The marks are visible in both themes, on the bar and behind it.
  for (const value of ["light", "dark"]) {
    await useTheme(page, value);
    for (const sign of [".merge-mark", ".merge-bar"])
      assert(
        (await contrast(chart.locator(sign).first(), { fill: true })) >= 3,
      );
  }

  // The keyboard moves through the days, and opens and closes one.
  const last = (await places.count()) - 1;
  await places.nth(last).focus();
  await press(page, "ArrowRight");
  assert(await isFocused(places.nth(last)));
  await press(page, "ArrowLeft");
  assert(await isFocused(places.nth(last - 1)));
  await press(page, "Home");
  assert(await isFocused(places.first()));
  await press(page, "End");
  assert(await isFocused(places.nth(last)));
  assert.equal(await open.count(), 0);
  await press(page, "Enter");
  await open.waitFor();
  assert.equal(await places.nth(last).getAttribute("aria-expanded"), "true");
  await press(page, "Space");
  await open.waitFor({ state: "detached" });
  await press(page, "Enter");
  const next = open.getByRole("button", { name: "Next day" });
  const previous = open.getByRole("button", { name: "Previous day" });
  assert.equal(await next.getAttribute("aria-disabled"), "true");
  await previous.focus();

  // Each day has the tasks of its bar, and the reasons of its marks.
  const found = await rows();
  const reasons = [];
  const untitled = [];
  let again = 0;
  let twice;
  for (let i = last; i >= 0; i--) {
    const [day, merged, problems, recorded] = found[i];
    await open.getByRole("heading", { name: day, exact: true }).waitFor();
    const items = open.getByRole("listitem");
    // Only a task that the page does not know has its ID.
    untitled.push(
      ...(await items.filter({ hasText: "example/" }).allInnerTexts()),
    );
    const old = items.filter({ hasText: "Merged again later" });
    const marked = items.filter({ has: page.locator(".problem-reason") });
    assert.equal((await items.count()) - (await old.count()), Number(merged));
    assert.equal(await marked.count(), Number(problems));
    again += await old.count();
    for (const item of await marked.all())
      if ((await item.locator(".problem-reason").count()) === 2)
        twice = places.nth(i);
    reasons.push(
      ...(await open.locator(".problem-reason").allInnerTexts()).map((text) =>
        text.trim(),
      ),
    );
    if (!(await items.count()))
      await open
        .getByText(recorded === "No" ? "Not recorded" : "No merge", {
          exact: true,
        })
        .waitFor();
    const partly = open.getByText("Only a part of this day is in the period.");
    assert.equal(await partly.count(), i ? 0 : 1, day);
    if (i) await press(page, "Enter");
  }
  assert.equal(again, 1);
  assert.deepEqual(untitled, ["example/plants#71"]);
  assert.equal(await previous.getAttribute("aria-disabled"), "true");
  for (const kind of [
    /^Taken back by #\d+$/,
    /^Taken back by the commit [0-9a-f]{7}$/,
    /^The main branch was broken since this merge$/,
    /^You said that it caused the problem in #\d+$/,
  ])
    assert(
      reasons.some((reason) => kind.test(reason)),
      reasons.join("\n"),
    );
  assert.equal(reasons.length, 7);
  // The arrow at the edge keeps the focus.
  assert(await isFocused(previous));

  // The mouse opens the day with two reasons, and the same place closes it.
  await twice.click();
  await open.getByText("The main branch was broken since this merge").waitFor();
  await open.getByText(/^Taken back by #/).waitFor();
  await views("open", chart, open);
  await twice.click();
  await open.waitFor({ state: "detached" });

  // A narrow place opens too, and nothing moves sideways.
  await narrow();
  await places.nth(last - 1).click();
  await open.waitFor();
  assert(await fits(map));
  await open.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await shot("open-narrow");
  await wide();

  // A task opens from its day, and the page comes back.
  const task = open.getByRole("link").first();
  await task.focus();
  await press(page, "Enter");
  await dialog.waitFor();
  assert.equal(await dialog.getByText("This task is not in").count(), 0);
  await press(page, "Escape");
  await dialog.waitFor({ state: "detached" });
  await chart.waitFor();

  // A tap on a phone.
  const context = await page
    .context()
    .browser()
    .newContext({
      ...{ hasTouch: true, isMobile: true },
      viewport: { width: 390, height: 844 },
    });
  const phone = await context.newPage();
  phone.setDefaultTimeout(5000);
  await phone.goto(base + "/?demo#projects/plants/results");
  const touched = partsOf(
    { page: phone, map: phone.getByRole("main") },
    "Merged each day",
  );
  // Just after midnight, nothing is merged today yet.
  await touched.places.nth(last - 1).tap();
  await touched.open.getByRole("listitem").first().waitFor();
  await touched.places.nth(last - 1).tap();
  await touched.open.waitFor({ state: "detached" });
  await context.close();
});

// A project without a code service: its finished tasks, and what the owner says of them.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, openLine } = demo;
  const { chart, title, places, open, goTo, rows } = partsOf(
    demo,
    "Finished each day",
  );
  const views = areaViewsOf(demo);
  await goTo("projects/clock/results");
  await chart.waitFor();
  const says = (count) =>
    title
      .getByText(`3 finished · ${count} with a problem that you recorded`)
      .waitFor();
  await says(1);
  assert.equal(sum(await rows(), 1), 3);
  assert.doesNotMatch(await chart.innerText(), /at least|merge/i);
  assert.equal(await map.locator("dl.figures").count(), 0);
  const last = (await places.count()) - 1;
  await places.nth(last - 5).click();
  await open
    .getByText(
      "You said that it caused the problem in Keep the time after a new start",
    )
    .waitFor();
  await views("finished", chart);

  // The owner changes the cause, removes it and chooses again.
  const caused = dialog.getByRole("region", { name: "Caused by" });
  const choice = caused.getByRole("combobox", {
    name: "The task that caused it",
  });
  await goTo(
    "projects/clock/tasks/" +
      encodeURIComponent("work:a1000000-0000-4000-8000-000000000102"),
  );
  await openLine("Cost and results");
  await caused.getByRole("link", { name: "Show the seconds" }).waitFor();
  await caused.getByRole("button", { name: "Change" }).click();
  await choice.waitFor();
  const names = await choice.locator("option").allInnerTexts();
  assert.equal(names.length, 3);
  assert(!names.some((name) => name.includes("Keep the time")));
  await views("cause", dialog, caused);
  await choice.selectOption({ index: 1 });
  await page.locator(".toast").getByText("Cause saved").first().waitFor();
  await caused
    .getByRole("link", { name: "Choose a color for the hands" })
    .waitFor();
  await caused.getByRole("button", { name: "Remove" }).click();
  await later(caused.getByRole("link"), { state: "hidden" });
  await button("Did another task cause this problem?").waitFor();
  await press(page, "Escape");
  await dialog.waitFor({ state: "detached" });
  await goTo("projects/clock/results");
  await says(0);
});

// Without the costs, the project says why, and the owner can try again.
await prove(async ({ page, map, base }) => {
  const { projectId, synthetic } = await answerProject(page);
  const [project] = synthetic.projects;
  const repository = folderRepository(project.sourceId);
  Object.assign(project, { repository });
  project.services.code = { repository };
  await page.route("**/api/page/results?*", (route) =>
    route.fulfill({
      json: {
        ...{ since: new Date().toISOString(), repository },
        ...{ steps: [], findings: [], pulls: [], works: [], checks: [] },
        ...{ causes: [], workCauses: [] },
      },
    }),
  );
  let asked = 0;
  await page.route("**/api/page/project-costs*", (route) => {
    asked++;
    return route.fulfill({ status: 500, json: { error: "It did not work." } });
  });
  await page.goto(`${base}/#projects/${projectId}/results`);
  const area = map.getByRole("region", { name: "How the work goes" });
  await area.getByRole("alert").getByText("It did not work.").waitFor();
  const before = asked;
  await area.getByRole("button", { name: "Retry" }).click();
  await area.getByRole("alert").waitFor();
  assert(asked > before);
});
