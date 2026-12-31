import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, contrast, useTheme } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const title = "Rules from the reviews";
const order = [
  "Comes back",
  "Too early",
  "Seen less",
  "Not seen again",
  "No longer in the project",
];

const parts = (demo) => {
  const { page } = demo;
  const { area, enter, focused, named } = partsOf(demo);
  const followed = area("Rules that Ducky follows");
  const card = page.getByRole("dialog", { name: title, exact: true });
  return {
    ...{ card, enter, focused, followed },
    line: workflowIn(page).line(title),
    rows: followed.locator("ol > li"),
    asked: area("Needs you").locator(".attention").filter({ hasText: title }),
    tab: (name) => named(name).click(),
    rule: (number) =>
      card.locator("ol > li").filter({
        has: page.getByLabel("Text of rule " + number),
      }),
  };
};

const readable = async (area) => {
  for (const target of await area
    .locator("p, h3, h4, small, code, summary, .status, button:enabled")
    .all())
    if (await target.isVisible())
      assert((await contrast(target)) >= 4.5, await target.innerText());
};

const goToProject = (page) =>
  page.evaluate(() => {
    location.hash = "projects/plants";
  });

// The proposal shows the rule of today with its numbers, then the list shows each state.
await proveDemo(async (demo) => {
  const { page, map } = demo;
  const { asked, card, enter, followed, line, rows, rule, tab } = parts(demo);
  const area = areaViewsOf(demo);
  await goToProject(page);
  await enter(asked);
  await card.waitFor();
  const change = rule(1);
  for (const part of [
    "Add a test",
    "It takes the place of “Give each date in a test a time zone.” (Text) in AGENTS.md",
    "What changes in the project “Dates in tests: always with a time zone.” in AGENTS.md",
    /The mistake came back in \d+ of 24 pull requests, 7 of 26 before/,
  ])
    await change.getByText(part).first().waitFor();
  // It is said once.
  assert.equal(await change.getByText("It takes the place of").count(), 1);
  // The two others are about no rule that Ducky follows.
  assert.equal(await card.getByText("The mistake came back").count(), 1);
  await readable(card);
  await area("proposal", change);

  // A proposal comes first on the line. Without one, the rules are there.
  await enter(card.getByRole("button", { name: "Close the proposals" }));
  await card.waitFor({ state: "detached" });
  await tab("Workflow");
  await line.stateIs("4 rules · 1 comes back");
  await line.open();
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator(".status").allInnerTexts(), order);
  assert.deepEqual(
    await followed
      .getByRole("list", { name: "How many rules are in each state" })
      .getByRole("listitem")
      .allInnerTexts(),
    order.map((name) => "1 " + name),
  );
  for (const [i, part] of [
    /^\d+ of 24 pull requests, 7 of 26 before$/,
    "1 of 4 pull requests, 5 of 14 before",
    "1 of 23 pull requests, 9 of 50 before",
    "0 of 15 pull requests, no number from before",
    "1 of 20 pull requests, 4 of 22 before",
  ].entries())
    await rows.nth(i).getByText(part).waitFor();
  await followed.getByText("These numbers do not say why.").waitFor();

  await followed.getByRole("button", { name: /^About the rules/ }).waitFor();

  // Each comment has a link, and the earlier version opens with the keyboard.
  const links = rows.first().getByRole("link");
  assert.match(
    await links.first().getAttribute("href"),
    /^https:\/\/github\.com\/example\/plants\/pull\/(\d+)#discussion_r\1\d+$/,
  );
  const few = await links.count();
  await enter(rows.first().getByRole("button", { name: /^Show \d+ more$/ }));
  assert((await links.count()) > few);
  assert.equal(await rows.nth(3).getByRole("link").count(), 0);
  const earlier = rows.nth(1).locator("summary");
  await enter(earlier);
  await rows.nth(1).getByText("Say the unit of each amount").waitFor();
  await rows
    .nth(1)
    .getByText("The mistake came back in 5 of 14 pull requests.")
    .waitFor();
  await readable(followed);
  await area("list", map, followed);
  await area("list-end", map, rows.last());
  await useTheme(page, "light");
  await readable(followed);
  await useTheme(page, "dark");

  // The rules stay after a choice.
  await line.choice("When does it learn?").value("Every week").click();
  await page.getByText("Demo · It learns every week").waitFor();
  await line.stateIs("4 rules · 1 comes back");
});

// The same on a phone, with the keyboard.
await proveDemo(async (demo) => {
  const { page, map, fits, narrow, shot } = demo;
  const { asked, card, enter, followed, line, rows, rule, tab } = parts(demo);
  await narrow();
  await goToProject(page);
  await enter(asked);
  await card.waitFor();
  await rule(1).getByText("The mistake came back").waitFor();
  assert(await fits(card));
  await shot("phone-proposal");
  await enter(card.getByRole("button", { name: "Close the proposals" }));
  await tab("Workflow");
  await line.stateIs("4 rules · 1 comes back");
  await line.open();
  await enter(rows.nth(1).locator("summary"));
  await rows.nth(1).getByText("Say the unit of each amount").waitFor();
  await followed.scrollIntoViewIfNeeded();
  for (const part of [map, followed]) assert(await fits(part));
  await shot("phone-open");
});

// What Ducky cannot read says so, and one click reads it again. A project without a merged
// rule has no list.
await prove(async (demo) => {
  const { page, base, shot } = demo;
  const { followed, line, rows, tab } = parts(demo);
  const { projectId, synthetic } = await answerProject(page);
  synthetic.errors = {};
  synthetic.bots = [
    bot("p1", "Builder"),
    bot("p1", "Helper", { kind: "assistant" }),
  ];
  const at = new Date().toISOString();
  const lessons = { list: [], weekly: [] };
  synthetic.lessons = lessons;
  let fails = true;
  const since = {
    pulls: [8],
    comments: [{ id: crypto.randomUUID() + ".1", pull: 8 }],
  };
  await page.route("**/api/lessons/rules*", (route) => {
    const { searchParams } = new URL(route.request().url());
    assert.equal(searchParams.get("project"), projectId);
    return fails
      ? route.fulfill({ status: 502, json: { error: "No answer." } })
      : route.fulfill({
          json: Array.from({ length: 7 }, (_, i) => ({
            ...{ id: crypto.randomUUID(), text: `Rule ${i + 1}.` },
            ...{ how: "check", file: "lint.config.js", mergedAt: at, pull: 7 },
            ...{ state: "early", since, before: { pulls: [], comments: [] } },
          })),
        });
  });
  await page.goto(base + "/#projects/" + projectId);
  await tab("Workflow");
  await line.stateIs("When you ask");
  await line.open();
  assert.equal(await followed.count(), 0);
  const states = { back: 0, early: 7, less: 0, never: 0, gone: 0 };
  synthetic.lessons = { ...lessons, followed: [{ projectId, states }] };
  await page.clock.runFor(16000);
  await line.stateIs("7 rules");
  await followed.getByRole("alert").waitFor();
  await shot("failed");
  fails = false;
  await followed.getByRole("button", { name: "Try again" }).click();
  await rows
    .first()
    .getByText("1 of 1 pull request, no number from before")
    .waitFor();
  // A long list does not push the rest of the panel away.
  assert.equal(await rows.count(), 5);
  await followed.getByRole("button", { name: "Show 2 more" }).click();
  assert.equal(await rows.count(), 7);
  // A finding of a review in Ducky has no page of its own.
  await rows.first().getByText("#8, in Ducky").waitFor();
  assert.equal(await followed.getByRole("alert").count(), 0);
});
