import assert from "node:assert/strict";
import { bot as saved } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerTask } from "./lib/server.mjs";
import { readable } from "./lib/steps.mjs";
import { press, teamOf, touchable } from "./lib/team.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// 60 characters is the longest name that Ducky accepts.
const long = "Careful reviewer of accessibility and internationalization 1";
assert.equal(long.length, 60);

const partsOf = (tools) => {
  const { map, dialog } = tools;
  const panel = map.getByRole("region", { name: "New names for your bots" });
  const choose = (area, name) => area.getByRole("button", { name });
  return {
    ...teamOf(tools),
    panel,
    use: choose(panel, "Use the new names"),
    keep: choose(panel, "Keep my names"),
    confirm: choose(dialog, "Use the new names"),
    list: dialog.getByRole("list", { name: "New names" }),
    // The first line of a row: the name of a bot, and its kind when it differs.
    nameOf: (row) => row.locator("b, .beside-name").allInnerTexts(),
  };
};

// The owner gives the new names to the bots of one project, or keeps the old ones.
const inProject = proveDemo(async (demo) => {
  const { page, base, map, dialog, button, narrow, wide, fits } = demo;
  const parts = partsOf(demo);
  const { bot, bots, confirm, keep, list, nameOf, openTab, panel, use } = parts;
  const views = areaViewsOf(demo);
  await openTab("browser");
  await panel.getByText("11 of your bots can get theirs.").waitFor();
  assert.equal(await panel.getByText("follows My team").count(), 0);
  await views("panel", panel);
  await narrow();
  await touchable(panel.getByRole("button"));
  await wide();

  await use.click();
  await dialog.getByRole("heading", { name: "Use the new names?" }).waitFor();
  const lines = await list.getByRole("listitem").allInnerTexts();
  assert.equal(lines.length, 11);
  assert(lines.includes("Designer → Pixel Peeper"));
  // The names that the owner chose, and the two that stay, are not there.
  assert.doesNotMatch(lines.join(), /planner|opinion|Chief|Gardener/);
  await views("dialog", dialog);
  await button("Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  await bot("Designer").waitFor();

  await press(use);
  await press(confirm);
  await parts.toast.getByText("New names saved").waitFor();
  await parts.closed();
  await panel.waitFor({ state: "detached" });
  assert.deepEqual(await nameOf(bot("Pixel Peeper")), [
    "Pixel Peeper",
    " · Designer",
  ]);
  // Its name says its kind already.
  assert.deepEqual(await nameOf(bot("Chief of Staff")), ["Chief of Staff"]);

  // The longest name wraps with its kind, in the list and in the panel of the bot.
  await bot("Breaker").click();
  await dialog
    .getByRole("heading", { name: "Breaker · Tester", exact: true })
    .waitFor();
  await button("Change").click();
  await dialog.getByLabel("Name").fill(long);
  await button("Save bot").click();
  await dialog.waitFor({ state: "hidden" });
  await views("rows", map, bot(long));
  // The list of the reviewers has the room of a phone too.
  await openTab("browser", "workflow");
  const review = workflowIn(page).line("Review");
  await review.open();
  await narrow();
  await readable(review.area.locator("li", { hasText: long }), "reviewers");
  await wide();
  await views("reviewers", review.area, review.bot(long));
  await openTab("browser");
  await bot(long).click();
  await dialog.getByRole("heading", { name: long }).waitFor();
  await views("bot", dialog);
  await page.keyboard.press("Escape");

  // A reload brings the demo back.
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/browser/team");
  await keep.click();
  await parts.toast.getByText("Your names stay").waitFor();
  await panel.waitFor({ state: "detached" });
  await bot("Designer").waitFor();
  await openTab("notes");
  await openTab("browser");
  await bots.first().waitFor();
  assert.equal(await panel.count(), 0);
  assert(await fits(map));
  console.log(
    "the owner takes the new names of a project, or keeps the old ones",
  );
});

// In a team, the projects that follow get the names too.
const everywhere = proveDemo(async (demo) => {
  const { page, map, dialog, button } = demo;
  const parts = partsOf(demo);
  const { answer, bot, closed, confirm, effect, following, line } = parts;
  const { list, nameOf, openTab, panel, question, start, use } = parts;
  const views = areaViewsOf(demo);

  // Where the owner reads what a bot of My team is.
  await openTab("songs");
  const missing = following.getByRole("listitem", { name: "Judge" });
  assert.deepEqual(await nameOf(missing), ["Judge", " · Chief of Staff"]);
  await views("missing", following);
  await openTab("notes");
  await button("Choose a team").first().click();
  const legends = start("Notes").locator("legend");
  assert.deepEqual(
    [
      await legends.first().innerText(),
      await legends.last().innerText(),
      await line(start("Notes"), "Builder").count(),
    ],
    ["Builder · Implementer", "Workflow", 1],
  );
  await views("follow", dialog);
  await button("Cancel").click();
  await closed();

  await parts.openTeam();
  await bot("Builder").waitFor();
  assert.equal(await panel.count(), 0);
  await bot("Builder").click();
  await button("Change").click();
  await dialog.getByLabel("Name").fill("Implementer");
  await button("Save bot").click();
  await answer(/^Update/).click();
  await closed();
  await panel.getByText("1 of your bots can get theirs.").waitFor();

  // A project that follows offers the same change, and says where it is made.
  await openTab("poems");
  await panel.getByText("so the change is made there").waitFor();
  await views("panel-following", panel);
  await use.click();
  await list.getByText("Implementer → Executor").waitFor();
  await confirm.click();
  await question
    .getByRole("heading", {
      name: "Use the new names in all the projects of My team?",
    })
    .waitFor();
  await effect("Poems").getByText("Name: Implementer → Executor").waitFor();
  await question.getByText("Songs keeps its own").waitFor();
  await answer(/^Update/).click();
  await parts.toast.getByText("New names saved").waitFor();
  await closed();
  await panel.waitFor({ state: "detached" });
  await bot("Executor").waitFor();
  await openTab("songs");
  assert.equal(await bot("Executor").count(), 0);
  await page.keyboard.press("Escape");
  await map.getByRole("heading", { level: 1, name: "songs" }).waitFor();
  console.log("My team gives the new names to the projects that follow");
});

// A form shows the kind of the bots that the owner chooses for the next steps, and only the
// name of those that work there.
const inForm = prove(async (tools) => {
  const { page, base, dialog, mate, narrow, wide, fits, shot, newAgent } =
    tools;
  const { server, project } = await answerTask(page);
  const { id, sourceId: root } = project;
  const coder = saved(root, "Executor");
  const tester = saved(root, "Breaker", { kind: "tester" });
  const other = saved(root, long, { kind: "tester" });
  const chief = saved(root, "Judge", { kind: "chief" });
  server.bots = [coder, tester, other, chief];
  server.workflows = {
    ...{ runs: [], answering: [] },
    saved: [
      {
        ...{ sourceId: root, on: true, openPR: true, fix: "author" },
        ...{ review: [tester.id, other.id], final: chief.id },
      },
    ],
  };
  await page.goto(`${base}/#projects/${id}/tasks/42`);
  await page.evaluate(() => document.fonts.ready);
  await newAgent.click();
  await mate("Executor").check();
  const steps = dialog.getByRole("list", { name: "Next steps" });
  const picks = steps.locator(".member:has(input)");
  await picks.first().waitFor();
  assert.deepEqual(
    (await picks.allInnerTexts()).map((text) => text.trim()),
    ["Breaker · Tester", long + " · Tester", "Judge · Chief of Staff"],
  );
  // The one that writes the code and the owner only work there.
  assert.equal(await steps.locator(".beside-name").count(), 3);
  assert.equal(await steps.getByText("Implementer").count(), 0);
  const look = async (name) => {
    for (const size of [narrow, wide]) {
      await size();
      await steps.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await readable(steps, name, { joined: true });
      assert(await fits(dialog), name);
      assert(await fits(page.locator("html")), name);
      await shot(name + (size === narrow ? "-phone" : ""));
    }
  };
  await look("steps");
  const first = steps.getByRole("checkbox", { name: "Breaker · Tester" });
  await first.click();
  assert.equal(await first.isChecked(), false);
  assert.match(
    await picks
      .first()
      .locator(".beside-name")
      .evaluate((el) => getComputedStyle(el).textDecorationLine),
    /line-through/,
  );
  await look("steps-left-out");
  console.log("a form says the kind of the bots that the owner chooses");
});

await Promise.all([inProject, everywhere, inForm]);
