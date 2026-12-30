import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, contrast, useTheme } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const steps = ["Design", "Code", "Pull request", "Review", "Findings"];
const names = [
  ...[...steps, "Final check", "Merge"],
  ...["Conflicts", "Blocked agent", "Rules from the reviews"],
  "Cleanups",
  "Principles and goals",
];

const partsOf = ({ page, map }) => ({
  part: map.locator(".project-workflow"),
  over: page.locator(".over-text"),
  about: (name) =>
    map.getByRole("button", { name: "About " + name, exact: true }),
});

// Anyone can read each text and each mark, in both themes.
async function readable(page, area) {
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    for (const [targets, limit] of [
      ["h2, h3, h4, b, p, small, summary > span, .rule-state", 4.5],
      [".line-mark, .bot-picture, .explain", 3],
    ])
      for (const target of await area.locator(targets).all()) {
        if (!(await target.isVisible())) continue;
        const value = await contrast(target);
        assert(
          value >= limit,
          `${value} in ${theme}: ${await target.innerHTML()}`,
        );
      }
  }
  await useTheme(page, "dark");
}

// The closed page, with as many reviewers as fit at first.
const closed = proveDemo(async (demo) => {
  const { page, base, map, narrow, wide, fits, shot } = demo;
  const { line, onOff, toggle } = workflowIn(page);
  const { part } = partsOf(demo);
  await page.goto(base + "/?demo#projects/browser/workflow");
  const review = line("Review");
  await review.open();
  const kinds = ["Reviewer", "Optimizer", "Tester", "Simplifier"];
  for (const name of [...kinds, "Guardian", "Designer"]) {
    await review.bot(name).click();
    await page.locator(".toast").getByText("Workflow saved").waitFor();
    await later(page.locator(".toast"), { state: "hidden" });
  }
  // The keyboard closes it, and stays there.
  await review.summary.focus();
  await page.keyboard.press("Enter");
  await review.area.waitFor({ state: "hidden" });
  await review.summary.and(page.locator(":focus")).waitFor();
  await review.stateIs("6 bots");
  await review.state
    .getByRole("img", {
      name: "Reviewer, Optimizer, Tester, Simplifier, Guardian, and Designer",
    })
    .waitFor();

  const marks = async () =>
    Promise.all(
      names.map((name) => line(name).mark.getAttribute("aria-label")),
    );
  // It is off, and each line still says what it would do.
  assert.deepEqual(
    await marks(),
    names.map(() => "Off"),
  );
  await readable(page, part);
  await shot("closed-off");
  await toggle.focus();
  await page.keyboard.press("Space");
  await onOff("On");
  assert.deepEqual(await marks(), [
    ...["Off", "On", "Needs you", "On", "On", "Off", "Needs you"],
    ...["Off", "Needs you", "Off", "Off", "Off"],
  ]);
  assert.deepEqual(
    await map.locator(".task-line > summary > h3").allInnerTexts(),
    names,
  );
  await readable(page, part);

  for (const [resize, width, highest] of [
    [wide, 1440, 800],
    [narrow, 390, 1000],
  ]) {
    await resize();
    await page.setViewportSize({ width, height: 1000 });
    const { height } = await part.boundingBox();
    const words = (await part.innerText()).split(/\s+/).filter(Boolean).length;
    console.log(`${width} px: ${Math.round(height)} px high, ${words} words`);
    assert(height <= highest, `${height} px at ${width}`);
    assert(words <= 200, `${words} words at ${width}`);
    assert(await fits(map));
    // Also the longest state is whole.
    for (const name of names)
      assert(await fits(line(name).state), `${name} is cut at ${width}`);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await shot("closed-" + width);
  }
});

// Each open line, on a computer and on a phone, in both themes.
const opened = proveDemo(async (demo) => {
  const { page, base, map, narrow, wide, fits } = demo;
  const { line } = workflowIn(page);
  const views = areaViewsOf(demo);
  for (const [address, project] of [
    ["projects/recipes/workflow", "recipes"],
    ["my-team", "team"],
  ]) {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
    for (const name of names) {
      const { area, at, open, summary } = line(name);
      await open();
      await readable(page, area);
      await views(
        `${project}-${name.toLowerCase().replaceAll(" ", "-")}`,
        map,
        at,
      );
      await narrow();
      // What a finger uses is large enough.
      for (const target of await area
        .locator("button:visible, select:visible, input:visible")
        .all()) {
        const { height } = await target.boundingBox();
        assert(height >= 40, `${name}: ${await target.innerText()} ${height}`);
      }
      assert(await fits(area), name);
      await wide();
      await summary.focus();
      await page.keyboard.press("Enter");
      await area.waitFor({ state: "hidden" });
    }
    if (project !== "team") continue;
    // What a project chooses for itself.
    await line("Merge").stateIs("In each project");
    await line("Rules from the reviews").stateIs("In each project");
  }
});

// An explanation opens over the page with the mouse, the keyboard and a finger.
const explained = proveDemo(async (demo) => {
  const { page, base, shot } = demo;
  const { about, over, part } = partsOf(demo);
  const { line } = workflowIn(page);
  const address = base + "/?demo#projects/recipes/workflow";
  await page.goto(address);
  const design = about("the design");
  await design.waitFor();
  const before = await part.boundingBox();
  const text = over.getByText("An Architect writes a design first.");

  await design.hover();
  await text.waitFor();
  assert.deepEqual(await part.boundingBox(), before);
  // The mouse can go to its link, which leads to the chapter of the guide.
  const link = over.getByRole("link", { name: "Read the guide" });
  await link.hover();
  assert.match(
    await link.getAttribute("href"),
    /docs\/guide\.md#start-each-task-with-a-design$/,
  );
  await shot("explanation-dark");
  await page.mouse.move(5, 5);
  await later(over, { state: "detached" });

  await design.focus();
  assert.equal(await over.count(), 0);
  await page.keyboard.press("Enter");
  await text.waitFor();
  // The line under it stays closed.
  assert.equal(await line("Design").area.count(), 0);
  await useTheme(page, "light");
  await shot("explanation-light");
  await page.keyboard.press("Escape");
  await later(over, { state: "detached" });
  await design.and(page.locator(":focus")).waitFor();

  const context = await page
    .context()
    .browser()
    .newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 844 },
    });
  const phone = await context.newPage();
  phone.setDefaultTimeout(5000);
  await phone.clock.install();
  await phone.goto(address);
  const mine = partsOf({ page: phone, map: phone.getByRole("main") });
  await mine.about("the findings").tap();
  await mine.over
    .getByText("this bot gets the findings in one message")
    .waitFor();
  const { x, width } = await mine.over.boundingBox();
  assert(x >= 0 && x + width <= 390);
  assert.equal(await workflowIn(phone).line("Findings").area.count(), 0);
  // It stays until another tap.
  await phone.clock.runFor(700);
  assert(await mine.over.isVisible());
  await phone.screenshot({
    path: new URL(
      "output/workflow-lines/explanation-phone.png",
      import.meta.url,
    ).pathname,
  });
  await phone.getByRole("heading", { name: "At any time" }).tap();
  await mine.over.waitFor({ state: "detached" });
  await context.close();
});

// A bot that does not fit any more, and a change that Ducky refuses.
const refused = prove(async (tools) => {
  const { page, base, map } = tools;
  const { synthetic } = await answerProject(page);
  const { sourceId } = synthetic.projects[0];
  const views = areaViewsOf(tools);
  const { choice, line } = workflowIn(page);
  const mate = (id, name, kind) => ({
    ...synthetic.bots[0],
    ...{ id, name, kind, sourceId },
  });
  const [writer, judge] = [
    mate("00000000-0000-4000-8000-0000000000a1", "Writer", "implementer"),
    mate("00000000-0000-4000-8000-0000000000a2", "Judge", "implementer"),
  ];
  synthetic.bots = [writer, judge];
  synthetic.workflows = {
    runs: [],
    saved: [{ sourceId, on: true, openPR: true, final: judge.id }],
  };
  const posts = [];
  let reason = "Enable this project first.";
  await page.route("**/api/workflows", (route) => {
    const { workflow } = route.request().postDataJSON();
    posts.push(workflow);
    if (reason) return route.fulfill({ status: 409, json: { error: reason } });
    synthetic.workflows.saved = [workflow];
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(base + `/#projects/${synthetic.projects[0].id}/workflow`);
  const final = line("Final check");
  await final.stateIs("Cannot work");
  await final.open();
  await final.says("Judge is an Implementer.");
  await views("misfit", map, final.at);

  // The reason is in the line, and the old state comes back.
  const pull = line("Pull request");
  await pull.open();
  const opening = choice("How does it open?");
  await opening.value("You open it").click();
  await noteIn(pull.area).getByText(reason).waitFor();
  await opening.is("By itself");
  await pull.stateIs("Opens by itself");
  assert.equal(await noteIn(final.area).count(), 0);
  await views("refused", map, pull.at);

  // One click removes what does not fit.
  reason = undefined;
  await final.area.getByRole("button", { name: "Remove it here" }).click();
  await final.stateIs("Nobody");
  assert.equal(posts.at(-1).final, undefined);
  assert.equal(posts.at(-1).openPR, true);
});

await Promise.all([closed, opened, explained, refused]);
