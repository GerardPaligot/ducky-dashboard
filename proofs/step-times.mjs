import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";
import { areaViewsOf, contrast, useTheme, viewsOf } from "./lib/views.mjs";

// How long each step works or waits, in a plan, in the list of the tasks and in the card.
await proveDemo(async (demo) => {
  const {
    page,
    base,
    map,
    dialog,
    now,
    narrow,
    wide,
    fits,
    rows,
    shot,
    requests,
  } = demo;
  const { area, enter } = partsOf(demo);
  const areaViews = areaViewsOf(demo);
  const cardViews = viewsOf(demo);
  const plan = area("Plan at work");
  const project = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id + "/tasks");
    await map.locator(".roadmap").first().waitFor();
  };
  const step = (text) =>
    plan.locator(".panel > ol > li").filter({ hasText: text });
  const timeOf = (row) => row.locator(".step-time");
  // What the eye reads, without the sentence for a screen reader.
  const seen = async (row) =>
    (await timeOf(row).locator("b, small").allInnerTexts()).join(" · ");
  const spoken = (row) => timeOf(row).locator(".sr-only").innerText();

  await project("plants");
  const [weather, late] = [step("weather of my town"), step("on a map")];
  assert.equal(await seen(weather), "43 min · usually 20 min–1 h");
  assert.equal(await seen(late), "21 min · usually 1–4 · Longer than usual");
  // One without 20 earlier steps comes after the one that has a usual time.
  assert.equal(await seen(step("harvest of a year")), "14 min · usually 5–25");
  for (const [name, text] of [
    ["photos of a plant in order", "Waiting for 18 min"],
    ["which soil", "Waiting for 6 min"],
    ["tools in the shed", "Waiting for 17 min"],
    // Since its block came back, and not since its agent stopped.
    ["Save space", "Waiting for you for 4 min"],
    ["packet of seeds", "Waiting for you for 2 h 5 min"],
    ["Ready to merge", "Waiting for you for 25 min"],
    // The steps before it are not over, so it waits since the approval.
    ["when it rains", "Waiting for 6 h 20 min"],
  ]) {
    assert.equal(await seen(step(name)), text, name);
    assert.equal(await step(name).locator(".time-bar").count(), 0, name);
  }
  // Each kind has its color, and the words say the same.
  const isOrange = (row) =>
    timeOf(row).evaluate((el) => el.classList.contains("waiting"));
  assert.deepEqual(
    await Promise.all(
      [weather, late, step("which soil"), step("Save space")].map(isOrange),
    ),
    [false, true, false, true],
  );

  // A screen reader gets one sentence.
  assert.equal(
    await spoken(weather),
    "Write the code: 43 min so far, usually 20 min to 1 h.",
  );
  assert.equal(
    await spoken(late),
    "Check finished work: 21 min so far, usually 1 to 4 min. Longer than usual.",
  );
  await weather
    .getByRole("button", { name: /Write the code: 43 min so far/ })
    .waitFor();

  // The bars have one scale: 60 minutes, the longest usual time of the plan.
  const partsIn = (row) =>
    row.locator(".time-bar").evaluate((bar) => {
      const { left, width } = bar.getBoundingClientRect();
      return [...bar.children].map((el) => {
        const box = el.getBoundingClientRect();
        return [box.left - left, box.right - left].map((x) =>
          Math.round((x / width) * 60),
        );
      });
    });
  assert.deepEqual(await partsIn(weather), [
    [20, 60],
    [0, 43],
  ]);
  assert.deepEqual((await partsIn(late))[1], [0, 21]);
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    for (const row of [weather, late]) {
      const value = await contrast(row.locator(".usual"), { fill: true });
      assert(value >= 3, `${value.toFixed(2)} in the ${theme} theme`);
    }
  }
  await useTheme(page, "dark");

  // The time moves by itself.
  await page.clock.runFor(60_000);
  assert.equal(await seen(weather), "44 min · usually 20 min–1 h");
  assert.equal(await seen(late), "22 min · usually 1–4 · Longer than usual");
  assert.deepEqual(requests, []);

  // The icon explains the usual time.
  await enter(plan.getByRole("button", { name: "About the usual time" }));
  await page.getByText("It needs 20 of them.").waitFor();
  await page.keyboard.press("Escape");

  await areaViews("plan", map, weather);
  await areaViews("plan-late", map, late);
  await areaViews("plan-end", map, step("tools in the shed"));
  // The same on a phone in the light theme, which these views do not have.
  const lightPhone = async (title, at) => {
    await narrow();
    await useTheme(page, "light");
    await at.first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    assert(await fits(map), title);
    await shot(title + "-phone-light");
    await useTheme(page, "dark");
    await wide();
  };
  await lightPhone("plan", weather);
  await lightPhone("plan-late", late);

  // A phone has no bar in a row, and the same words.
  await narrow();
  assert(await timeOf(weather).isVisible());
  assert.equal(await plan.locator(".time-bar:visible").count(), 0);
  assert.equal(await seen(weather), "44 min · usually 20 min–1 h");
  const explain = plan.getByRole("button", { name: "About the usual time" });
  assert(await explain.isVisible());
  assert.equal(
    await plan.getByText("Agents", { exact: true }).isVisible(),
    false,
  );
  await wide();

  // A late step needs nobody.
  await map.getByRole("button", { name: /^Board/ }).click();
  const board = map.locator(".board");
  await board.waitFor();
  assert.equal(
    await board
      .locator(":scope > div")
      .filter({ has: page.getByRole("heading", { name: /^Needs you/ }) })
      .getByText("on a map")
      .count(),
    0,
  );

  // The card has a line for each reviewer at work, and its bars also on a phone.
  await project("plants");
  const card = now.locator(".card-times");
  await enter(step("harvest of a year").locator(".task-title"));
  await card.waitFor();
  const lines = card.locator(".step-time");
  assert.equal(await lines.count(), 2);
  assert.deepEqual(await card.locator(".time-name").allInnerTexts(), [
    "Beetle",
    "Weevil",
  ]);
  assert.equal(
    await lines.first().locator(".sr-only").innerText(),
    "Beetle. Review the change: 14 min so far, usually 5 to 25 min.",
  );
  assert.equal(
    await lines.last().locator(".sr-only").innerText(),
    "Weevil. Test the change: 9 min so far.",
  );
  assert.equal(await card.locator(".explain").count(), 1);
  // The bars start at the same place, whatever the names.
  const starts = await card
    .locator(".time-bar")
    .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().left));
  assert.equal(new Set(starts).size, 1);
  await narrow();
  assert.equal(await card.locator(".time-bar:visible").count(), 2);
  assert(await fits(dialog));
  await wide();
  await cardViews("card-reviewers");
  await page.keyboard.press("Escape");

  await enter(step("on a map").locator(".task-title"));
  await card.getByText("Longer than usual", { exact: false }).first().waitFor();
  assert.equal(await card.locator(".time-name").count(), 0);
  await cardViews("card-late");
  await page.keyboard.press("Escape");

  // A card about a pull request says the same as the row.
  await enter(step("Ready to merge").locator(".task-title"));
  assert.equal(await card.innerText(), "Waiting for you for 25 min");
  await cardViews("card-pull");
  await page.keyboard.press("Escape");

  // The plan is not needed: the list of the tasks has the same.
  await project("recipes");
  const times = rows.locator(".step-time");
  await times.first().waitFor();
  assert((await rows.locator(".time-bar:visible").count()) > 0);
  assert.equal(await rows.getByText(/^usually/).count(), 0);
  await areaViews("tasks", map, times);
  await lightPhone("tasks", times);
});
