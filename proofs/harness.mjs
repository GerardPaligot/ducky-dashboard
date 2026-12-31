import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { press, teamOf } from "./lib/team.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

const missing =
  "Codex does not have the plugin workbench for this account. Install it, or change the harness.";

const harnessOf = (map) => map.getByRole("region", { name: "Harness" });

// The owner chooses what the bots of a team start with, and one project keeps its own.
const setting = proveDemo(async (demo) => {
  const { page, map, narrow, wide, fits } = demo;
  const { openTab, openTeam } = teamOf(demo);
  const area = harnessOf(map);
  const choice = (name) => area.getByRole("button", { name, exact: true });
  const isChosen = async (choice) =>
    (await choice.getAttribute("aria-pressed")) === "true";
  const button = (name) => area.getByRole("button", { name, exact: true });
  const field = (name) => area.getByLabel(name, { exact: true });

  await openTeam();
  // Every new installation starts so, and a team follows nobody.
  assert(await isChosen(choice("Ducky's instructions")));
  assert.equal(await area.locator(".scope button").count(), 2);
  assert.equal(await button("Save the harness").count(), 0);
  await areaViewsOf(demo)("team", area);
  await press(choice("Custom"));
  assert(await isChosen(choice("Custom")));
  assert(await button("Save the harness").isDisabled());
  // The plugins that are there, and "Ducky's instructions" first for each one.
  const names = (name) => field(name).locator("option").allInnerTexts();
  const usual = "Ducky's instructions";
  const own = "Write another name…";
  await field("Plugin for Claude Code")
    .locator("option", { hasText: "toolbox" })
    .waitFor({ state: "attached" });
  assert.deepEqual(await names("Plugin for Claude Code"), [
    ...[usual, "toolbox", own],
  ]);
  await field("Plugin for Claude Code").selectOption("toolbox");
  assert.deepEqual(await names("Skill for “Write the code”"), [
    ...[usual, "build", "improve", "plan", "question", own],
  ]);
  await field("Skill for “Write the code”").selectOption("build");
  await area
    .getByLabel(/^A sentence that goes with it/)
    .fill("Keep the change small.");
  // This plugin is for the own conversations of the owner.
  await field("Plugin for Codex").selectOption(own);
  await field("Plugin for Codex, another name").fill("Ducky");
  await area.getByText("This plugin is for your own conversations.").waitFor();
  assert(await button("Save the harness").isDisabled());
  await field("Plugin for Codex, another name").fill("workbench");
  // The projects that change, before the click.
  await area.getByText(/planned starts will ask for a new approval/).waitFor();
  await areaViewsOf(demo)("custom", area);
  await narrow();
  assert(await fits(map));
  await wide();
  await button("Save the harness").click();
  await button("Save the harness").waitFor({ state: "hidden" });
  assert(await isChosen(choice("Custom")));

  // A project has the one of its team until it chooses.
  await openTab("songs");
  const bots = page.getByRole("heading", { name: "Harness" });
  await bots.waitFor();
  const same = area.getByRole("button", { name: /^Same as / });
  assert(await isChosen(same));
  await area.getByText(/says Custom, with toolbox and workbench\./).waitFor();
  await choice("Ducky's instructions").click();
  await area.getByText(/^This changes Songs\./i).waitFor();
  await button("Cancel").click();
  assert(await isChosen(same));
  await choice("Ducky's instructions").click();
  await button("Save the harness").click();
  await button("Save the harness").waitFor({ state: "hidden" });
  assert(await isChosen(choice("Ducky's instructions")));
  await areaViewsOf(demo)("project", area);
});

// A plugin that is missing starts nothing. One card says it, and a change of the harness ends it.
const waits = proveDemo(async (demo) => {
  const { page, map, dialog, button, narrow, wide, fits } = demo;
  const { openTask, newAgent, readPrompt } = demo;
  const { openTab } = teamOf(demo);
  const views = viewsOf(demo);
  const card = page
    .getByRole("complementary", { name: "Needs you" })
    .getByRole("button")
    .filter({ hasText: "Plugin missing" });
  await card.waitFor();
  assert.equal(await card.count(), 1);
  await card.click();
  await dialog.getByRole("heading", { name: "Plugin workbench" }).waitFor();
  await dialog.getByText(missing).waitFor();
  await dialog.getByText("Codex in Paseo on this Mac").waitFor();
  await dialog.getByText(/^Account of this Mac · /).waitFor();
  await dialog.getByText("Count the stamps of a letter").waitFor();
  await button("Check again").click();
  await button("Check again").waitFor();
  await dialog.getByText(missing).waitFor();
  await views("card");
  await page.keyboard.press("Escape");

  // The form says what starts. A tool without a plugin has the instructions of Ducky.
  await openTask("Write one letter with several people");
  await newAgent.click();
  await demo.pickBot("Writer");
  assert.equal(await dialog.getByText("Starts with").count(), 0);
  assert.match(await readPrompt(), /^Implement the task[\s\S]*Work in this/);
  await page.keyboard.press("Escape");
  // Its other tool gets the plugin too, by a name that no list has.
  await openTab("letters");
  const area = harnessOf(map);
  await area
    .getByLabel("Plugin for Claude Code", { exact: true })
    .selectOption("Write another name…");
  await area
    .getByLabel("Plugin for Claude Code, another name")
    .fill("workbench");
  const save = area.getByRole("button", { name: "Save the harness" });
  await save.click();
  await save.waitFor({ state: "hidden" });
  await openTask("Write one letter with several people");
  await newAgent.click();
  await demo.pickBot("Writer");
  await dialog.getByText("Starts with the skill workbench:build.").waitFor();
  const reason = dialog.getByText(missing.replace("Codex", "Claude"));
  await reason.waitFor();
  assert.match(await reason.innerText(), /Account: /);
  const starts = dialog.getByRole("button", { name: "Start Writer" });
  assert(await starts.isDisabled());
  await dialog.getByText("Plugin missing.", { exact: true }).waitFor();
  await reason.getByRole("button", { name: "Check again" }).click();
  await reason.waitFor();
  assert.match(
    await readPrompt(),
    /^\/workbench:build Implement the task[\s\S]*\nKeep the change small\./,
  );
  await reason.scrollIntoViewIfNeeded();
  await views("form");
  // With a design, two agents start, and each line names its own.
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    location.hash = "projects/letters/tasks/example%2Fletters%2341";
  });
  await newAgent.click();
  await demo.pickBot("Writer");
  await dialog.getByRole("switch", { name: "Start with a design" }).check();
  await dialog
    .getByText(/^Writer starts with the skill workbench:build\./)
    .waitFor();
  await dialog.getByText(/Writer cannot start\. Claude does not/).waitFor();
  await dialog.locator(".skill-note").scrollIntoViewIfNeeded();
  await views("form-design");
  await narrow();
  assert(await fits(dialog));
  await wide();
  await page.keyboard.press("Escape");

  // The harness of the project changes, so nothing waits for the plugin. The start asks.
  await openTab("letters");
  await area.getByRole("button", { name: "Ducky's instructions" }).click();
  await save.click();
  await card.waitFor({ state: "hidden" });
});

await Promise.all([setting, waits]);
