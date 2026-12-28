import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { pausedNote } from "../shared/plans.ts";
import { restoredReason, stepNames } from "../shared/workflows.ts";
import { bot, mate } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { areaViewsOf as viewsOf } from "./lib/views.mjs";

const parts = (map) => ({
  toggle: map.getByRole("switch", { name: /^Use this workflow/ }),
  opening: map.getByLabel("Open the pull request without asking me"),
  trigger: (name) => map.getByRole("listitem", { name, exact: true }),
  menu: (name) =>
    map.getByRole("combobox", { name: `Bot for “${name}”`, exact: true }),
  adding: map.getByRole("combobox", { name: "Add a bot to “A pull request" }),
  chip: (name) =>
    map
      .locator(".workflow-bot")
      .filter({ has: map.page().getByText(name, { exact: true }) }),
});

const opens = "A pull request opens";
const found = "A review has findings";
const followed = "Then the team continues";
const conflicts = "A pull request has conflicts";

// The project of the demo with a workflow, and one without.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, tabs, shot } = demo;
  const { pickBot, adjust, board, nav, narrow, wide, fits } = demo;
  const { now, newAgent, openLine, openMore } = demo;
  const views = viewsOf(demo);
  const { toggle, opening, trigger, menu, adding, chip } = parts(map);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const tab = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
  };
  const chosen = (name) =>
    menu(name).evaluate((el) => el.selectedOptions[0].textContent);
  // The bots that review, once there are as many as expected.
  const reviewers = async (...names) => {
    const slot = trigger(opens).locator(".chosen-bot");
    await slot.nth(names.length).waitFor({ state: "detached" });
    if (names.length) await slot.nth(names.length - 1).waitFor();
    assert.deepEqual(
      (await slot.allInnerTexts()).map((text) => text.split(" · ")[0]),
      names,
    );
  };
  const remove = (name) =>
    trigger(opens).getByRole("button", { name: "Remove " + name, exact: true });

  // Both ends are on screen first. A page that moves meanwhile gives another bot.
  const drag = async (name, id) => {
    await trigger(id).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await chip(name).first().dragTo(trigger(id));
  };

  // A new project starts nothing by itself.
  await tab("browser");
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await opening.isChecked(), false);
  await reviewers();
  assert.equal(await chosen(found), "The bot that wrote the code");
  assert.equal(await chosen(conflicts), "No bot");
  await trigger(opens).getByText("Empty. It starts nothing.").waitFor();
  await trigger(found).getByText("No bot reviews the pull request").waitFor();
  await map.getByText("A change applies to the next tasks.").waitFor();
  await shot("off-dark");
  // Every kind that can post its findings can start there.
  assert.deepEqual(await adding.locator("option").allTextContents(), [
    "Choose a bot",
    "Reviewer",
    "Architect",
    "Optimizer",
    "Documenter",
    "Guardian",
    "Simplifier",
    "Tester",
  ]);
  await drag("Optimizer", opens);
  await reviewers("Optimizer");
  // Reviews of different kinds start together.
  await drag("Reviewer", opens);
  await reviewers("Optimizer", "Reviewer");
  await drag("Tester", opens);
  await reviewers("Optimizer", "Reviewer", "Tester");
  // Six fit at first.
  await drag("Simplifier", opens);
  await reviewers("Optimizer", "Reviewer", "Tester", "Simplifier");
  assert.equal(await trigger(opens).getByRole("alert").count(), 0);
  await views("review-kinds", map, trigger(opens));

  // One without bots says how to make them.
  await tab("notes");
  await map.getByText("This project has no bots yet. A workflow").waitFor();
  await shot("no-bots-dark");
  await button("Create bots").click();
  await button("Create both").waitFor();

  await tab("recipes");
  assert(await toggle.isChecked());
  await reviewers("Taster", "Stopwatch");
  await views("tab", map);

  // A bot that fits takes the place of the other one. The rest get a reason.
  await drag("Mender", found);
  await trigger(found).locator(".slot").getByText("Mender").waitFor();
  await drag("Cook", opens);
  await trigger(opens)
    .getByText(
      "“A pull request opens” needs an Architect, Optimizer, Simplifier, Reviewer, Tester, Documenter or Guardian. Cook is an Implementer.",
    )
    .waitFor();
  await reviewers("Taster", "Stopwatch");
  await views("refused", map, trigger(opens));
  await drag("Swift", conflicts);
  await trigger(conflicts)
    .getByText(
      "“A pull request has conflicts” needs an Implementer. Swift is an Optimizer.",
    )
    .waitFor();
  assert.deepEqual(await menu(conflicts).locator("option").allTextContents(), [
    "No bot",
    "The bot that wrote the code",
    "Cook",
    "Mender",
    "Untangler",
  ]);
  assert.equal(await chosen(conflicts), "Untangler");
  await views("conflicts", map, trigger(conflicts));
  // The same bot is refused, and a third one is added to the two others.
  await drag("Taster", opens);
  await trigger(opens).getByText("Taster is already in").waitFor();
  await reviewers("Taster", "Stopwatch");
  await drag("Quiet taster", opens);
  await reviewers("Taster", "Stopwatch", "Quiet taster");
  assert.equal(await trigger(opens).getByRole("alert").count(), 0);
  await trigger(found)
    .getByText("Quiet taster does not post comments on GitHub")
    .waitFor();
  assert.deepEqual(await adding.locator("option").allTextContents(), [
    "Choose a bot",
    "Swift",
    "Sage",
    "Inspector",
  ]);
  await views("three-reviewers", map, trigger(opens));

  // Each one is removed alone. With the keyboard, the focus stays in the trigger.
  const focused = (at) => at.evaluate((el) => el === document.activeElement);
  await remove("Taster").focus();
  await page.keyboard.press("Enter");
  await reviewers("Stopwatch", "Quiet taster");
  assert(await focused(adding));
  await remove("Stopwatch").focus();
  await page.keyboard.press("Enter");
  await reviewers("Quiet taster");
  await trigger(found).getByText("so this trigger cannot work").waitFor();
  await views("no-comments", map, trigger(found));
  assert.deepEqual(await adding.locator("option").allTextContents(), [
    "Choose a bot",
    "Taster",
    "Stopwatch",
    "Swift",
    "Sage",
    "Inspector",
  ]);
  await adding.focus();
  await page.keyboard.press("T");
  await reviewers("Quiet taster", "Taster");
  // The page takes no other change of the workflow until then.
  await page.getByText("Workflow saved").waitFor();
  assert(await focused(adding));
  await adding.selectOption({ label: "Stopwatch" });
  await reviewers("Quiet taster", "Taster", "Stopwatch");
  await narrow();
  await remove("Quiet taster").click();
  await reviewers("Taster", "Stopwatch");
  await wide();
  // It is still there when the owner returns.
  await tabs.getByText("Team").click();
  await tabs.getByText("Workflow").click();
  assert.equal(await chosen(found), "Mender");

  const another = async () => {
    await openMore();
    await newAgent.click();
  };
  // Without the switch, the form has no workflow.
  const start = async () => {
    await tabs.getByText("Tasks").click();
    await map.getByText("Scale a recipe for more people").click();
    await another();
    await pickBot("Cook");
  };
  const follow = dialog.getByRole("switch", { name: followed });
  const steps = dialog.getByRole("list", { name: "Next steps" });
  // Each step of the team, with the words that a screen reader adds.
  const team = async () =>
    (await steps.getByRole("listitem").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    );
  // Opens one of the prompts, and checks what Ducky fills in later.
  const showPrompt = async (name, ...more) => {
    await button("See the full prompts").click();
    await dialog.getByRole("tab", { name, exact: true }).click();
    const prompt = dialog.getByRole("tabpanel", { name }).locator("pre");
    assert.deepEqual(
      [...new Set(await prompt.locator("mark").allTextContents())].sort(),
      ["<commit of the pull request>", ...more, "<number of the pull request>"],
    );
    await dialog
      .getByText("Ducky adds only what is marked in the prompts")
      .waitFor();
    return prompt;
  };
  await toggle.click();
  await map.locator("h2 code").getByText("Off").waitFor();
  await start();
  await button("Start Cook").click({ trial: true });
  assert.equal(await follow.count(), 0);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await tabs.getByText("Workflow").click();
  await toggle.click();
  await map.locator("h2 code").getByText("On").waitFor();

  // It is on for a new task, with each step and its prompt.
  await start();
  assert(await follow.isChecked());
  assert.deepEqual(await team(), [
    "Cook opens the pull request",
    "Reviewers for this task Taster Stopwatch review",
    "Mender fixes the findings",
    "You merge",
  ]);
  await dialog.getByText("Untangler helps if there are conflicts.").waitFor();
  await dialog
    .getByText(
      "Reviews are posted as sample-owner, and everyone can read them.",
    )
    .waitFor();
  await views("form", dialog, steps);
  await button("See the full prompts").click();
  assert.deepEqual(await dialog.getByRole("tab").allTextContents(), [
    "Start",
    "Open PR",
    "Review · Taster",
    "Review · Stopwatch",
    "Fix findings",
    "Fix conflicts",
  ]);
  await button("Back").click();
  const conflictPrompt = await showPrompt("Fix conflicts");
  await dialog.getByText("at most 3 times").waitFor();
  await views("form-conflicts", dialog, conflictPrompt);
  await button("Back").click();
  // Nobody knows yet where a reviewer works, so its prompt says what to do in both cases.
  const kind = "<new or shared>";
  const reviewing = await showPrompt("Review · Taster", kind);
  const text = await reviewing.innerText();
  assert(text.includes(`This worktree is ${kind}.`));
  assert.match(text, /If it is shared, .* Do not change its branch/);
  assert.match(text, /If it is new, .* Check out the PR head detached/);
  await dialog
    .getByText("whether the worktree of a reviewer is new or shared.")
    .waitFor();
  await views("form-review", dialog, reviewing.getByText(kind));
  await button("Back").click();
  const second = await showPrompt("Review · Stopwatch", kind);
  await second.getByText("Look only at what makes a page slow.").waitFor();
  await button("Back").click();
  // Each reviewer can be left out for this task, also with the keyboard.
  const wanted = dialog.getByRole("group", { name: "Reviewers for this task" });
  const taster = wanted.getByLabel("Taster");
  const stopwatch = wanted.getByLabel("Stopwatch");
  assert(await taster.isChecked());
  assert(await stopwatch.isChecked());
  await taster.focus();
  await page.keyboard.press("Space");
  // It stays there, so that a click brings it back, but it has no prompt.
  assert.equal(await taster.isChecked(), false);
  assert(await stopwatch.isChecked());
  await button("See the full prompts").click();
  await dialog
    .getByRole("tab", { name: "Review · Stopwatch", exact: true })
    .waitFor();
  assert.equal(await dialog.getByRole("tab", { name: /^Review/ }).count(), 1);
  await button("Back").click();
  await views("form-one-reviewer", dialog, wanted);
  await stopwatch.uncheck();
  await dialog.getByText("Nobody reviews.").waitFor();
  // Without a review, there is nothing to fix.
  assert.deepEqual(await team(), [
    "Cook opens the pull request",
    "Reviewers for this task Taster Stopwatch review",
    "You merge",
  ]);
  assert.equal(await dialog.getByText("Reviews are posted as").count(), 0);
  await views("form-no-reviewer", dialog, wanted);
  await taster.check();
  await stopwatch.check();
  // The owner can turn it off for this task.
  await follow.uncheck();
  await dialog.getByText("Nobody continues.").waitFor();
  assert.equal(await steps.count(), 0);
  await shot("form-off-dark");
  await button("Start Cook").click();
  await openLine("Agents");
  await dialog.locator(".session", { hasText: "Cook" }).waitFor();
  const noSteps = dialog.getByRole("heading", { name: "Steps", exact: true });
  assert.equal(await noSteps.count(), 0);

  // With it, the task shows where its workflow is.
  await another();
  await pickBot("Cook");
  await steps.waitFor();
  await button("Start Cook").click();
  await now.getByText("Writing the code").waitFor();
  assert.match(
    await (await openLine("Steps")).innerText(),
    /Cook[\s\S]*Taster[\s\S]*Stopwatch[\s\S]*Mender/,
  );
  await page.keyboard.press("Escape");
  await map
    .locator(".project-task")
    .filter({ hasText: "Scale a recipe" })
    .getByText("Writing the code")
    .waitFor();

  // A planned one keeps its steps, and starts with them.
  await map.getByText("Scale a recipe for more people").click();
  await another();
  await pickBot("Cook");
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await steps.waitFor();
  await taster.uncheck();
  const planned = map
    .locator(".plan .row")
    .filter({ hasText: "Scale a recipe for more people" });
  // Ducky's overview lists it, and the form returns to the task.
  const planCook = async () => {
    await button("Plan Cook").click();
    await dialog.locator(".launch-actions").waitFor({ state: "detached" });
    await button("Close").click();
    await nav.getByRole("button", { name: "Overview" }).click();
  };
  await planCook();
  await planned.click();
  // Changing it keeps out the reviewer that was cleared.
  await button("Change").click();
  await stopwatch.waitFor();
  assert.equal(await taster.isChecked(), false);
  assert(await stopwatch.isChecked());
  await button("See the full prompts").click();
  await dialog
    .getByRole("tab", { name: "Review · Stopwatch", exact: true })
    .waitFor();
  assert.equal(await dialog.getByRole("tab", { name: /^Review/ }).count(), 1);
  await button("Back").click();
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await planned.click();
  await dialog.getByRole("heading", { name: "Next steps" }).waitFor();
  await steps.getByText("Mender").waitFor();
  await shot("plan-dark");
  await button("Start now").click();
  await dialog.waitFor({ state: "detached" });

  // One is in review, one is ready and one stopped.
  const taskOf = async (number, ...lines) => {
    await visit(`projects/recipes/tasks/example%2Frecipes%23${number}`);
    for (const line of lines) await openLine(line);
  };
  const list = dialog.getByRole("region", { name: "Steps", exact: true });
  await taskOf(32, "Steps");
  await now.getByText("Reviewing #42").waitFor();
  await openMore();
  await now.getByText("An agent that is working goes on.").waitFor();
  const step = (name) => list.locator("ol > li").filter({ hasText: name });
  await step("Taster").getByText("Finished").waitFor();
  await step("Stopwatch").getByText("Working").waitFor();
  // Both reviewers are in the worktree of the pull request.
  const place = "Worktree of this pull request";
  const refusal = "The worktree of this pull request is not available.";
  for (const name of ["Taster", "Stopwatch"])
    await step(name).getByText(place, { exact: true }).waitFor();
  assert.equal(await list.getByText(place, { exact: true }).count(), 2);
  assert.equal(await list.getByText(refusal).count(), 0);
  await views("running", dialog, now);
  await openLine("Agents");
  // The panel of one names the author and the other one.
  await dialog.locator(".session", { hasText: "Stopwatch" }).click();
  const sharing = dialog.getByRole("heading", {
    name: "Shares its worktree with",
  });
  await sharing.waitFor();
  assert.deepEqual(
    await sharing.locator("~ .line > .break-anywhere").allInnerTexts(),
    ["#32 · Cook Paseo", "#32 · Taster Paseo"],
  );
  await views("neighbours", dialog, sharing);
  await taskOf(32, "Steps", "Agents");
  await openMore();
  await button("Stop the workflow").click();
  await list.getByText("You stopped it.").waitFor();
  await list.getByText("You can still choose Review PR").waitFor();
  // The agent goes on, and the owner can do the step by hand.
  await dialog
    .locator(".session", { hasText: "Stopwatch" })
    .getByText("Working")
    .waitFor();
  await step("Stopwatch").getByText("Working").waitFor();
  assert.equal(await button("Dismiss").count(), 0);
  assert.equal(await button("Resume").count(), 0);
  await button("Review PR").click({ trial: true });
  await shot("stopped-by-me-dark");
  await taskOf(33, "Steps");
  await now.getByText("1 finding stays open.").waitFor();
  // One reviewer got a new worktree, and the task says why.
  await step("Taster").getByText(place, { exact: true }).waitFor();
  assert.equal(await step("Taster").getByText(refusal).count(), 0);
  await step("Stopwatch").getByText("New worktree", { exact: true }).waitFor();
  await step("Stopwatch")
    .getByText(refusal + " An agent is working there.")
    .waitFor();
  await views("ready", dialog, now);
  await taskOf(34, "Steps");
  await now
    .getByText("Stopwatch: Choose a Claude account that is signed in.")
    .waitFor();
  await step("Taster").getByText("Finished").waitFor();
  await step("Stopwatch").getByText("Failed").waitFor();
  // It never started, so it has no worktree.
  assert.equal(await step("Stopwatch").getByText("worktree").count(), 0);
  await now.getByText("A step that already started does not").waitFor();
  await views("stopped", dialog, now);
  // It continues from its step.
  await now.getByRole("button", { name: "Resume", exact: true }).click();
  await now.getByText("Reviewing #44").waitFor();
  await now.getByText("Ducky continues it in less than a minute.").waitFor();
  assert.equal(await now.getByRole("button", { name: "Resume" }).count(), 0);
  await views("resumed", dialog, now);

  // The conflicts of one are being solved, one is ready again and one stopped.
  const solver = list.getByRole("list", { name: "If it gets conflicts" });
  await taskOf(35, "Steps");
  await now.getByText("Fixing conflicts", { exact: true }).waitFor();
  await solver.getByText("Untangler").waitFor();
  await solver.getByText("Started 1 of at most 3 times").waitFor();
  await views("conflicts-running", dialog, now);
  await taskOf(37, "Pull requests");
  await now.getByText("the agent pushed nothing").waitFor();
  await now.getByText("You can still choose Fix conflicts").waitFor();
  await dialog
    .getByRole("button", { name: "Fix conflicts", exact: true })
    .click({ trial: true });
  await views("conflicts-stopped", dialog, now);
  await taskOf(36, "Steps");
  await now
    .getByText("Conflicts were solved after the review.", { exact: false })
    .waitFor();
  await views("conflicts-solved", dialog, now);
  // A ready one can leave the list and go on, or stop.
  await openMore();
  await button("Dismiss").click();
  await button("Dismiss").waitFor({ state: "detached" });
  await solver.getByText("Watching").waitFor();
  await button("Stop the workflow").click();
  await solver.getByText("Off", { exact: true }).waitFor();
  assert.equal(await button("Stop the workflow").count(), 0);

  // One fixes its findings while its pull request has conflicts, and says who solves them.
  const also = dialog.getByText("The pull request also has conflicts.");
  const solved = dialog.getByText("The workflow of its task solves them.");
  await taskOf(50, "Pull requests");
  await now.getByText("Fixing the findings", { exact: true }).waitFor();
  await also.waitFor();
  assert.equal(
    await also.innerText(),
    "The pull request also has conflicts. Ducky fixes them after this step.",
  );
  await solved.waitFor();
  await views("conflicts-later", dialog, now);
  // Without the workflow of the project, the owner has to do it.
  await page.keyboard.press("Escape");
  await tabs.getByText("Workflow").click();
  await toggle.click();
  await page.getByText("Workflow saved").waitFor();
  await tabs.getByText("Tasks").click();
  await map.getByText("Add a note to a recipe").first().click();
  await openLine("Pull requests");
  // The conflicts come first in the card, so the steps say it.
  await now.getByText("Has conflicts", { exact: true }).waitFor();
  await openLine("Steps");
  await also.waitFor();
  assert.equal(
    await also.innerText(),
    "The pull request also has conflicts. No bot fixes them now, so you have to do it.",
  );
  assert.equal(await solved.count(), 0);
  await now
    .getByRole("button", { name: "Fix conflicts", exact: true })
    .click({ trial: true });
  await views("conflicts-by-hand", dialog, now);
  // A task whose conflicts are being solved has its own text.
  await taskOf(35, "Steps");
  await now.getByText("Fixing conflicts", { exact: true }).waitFor();
  assert.equal(await also.count(), 0);
  // The demo starts over.
  await visit("projects/recipes/tasks/example%2Frecipes%2334");

  // Each of them is one entry, without its agents, and opens its task.
  const toBoard = map.getByRole("button", { name: /^Board/ });
  await page.keyboard.press("Escape");
  await toBoard.click();
  const needs = board.locator(":scope > div").first();
  const cards = needs.locator(":scope > div");
  assert.deepEqual(await cards.locator(".status").allTextContents(), [
    "Broken",
    // The planned agents of three other tasks.
    "Plan · Not started",
    "Plan · Unconfirmed",
    "Plan · Your choice",
    // The plan of the Chief of Staff.
    "Plan · Needs you",
    "Design to review",
    "Ready for you",
    "Workflow stopped",
    "Ready for you",
    "Workflow stopped",
    // The ones whose conflicts are being solved, or wait for the fix, need nobody.
    "Has conflicts",
    // The task that a planned agent waits for.
    "Ready to merge",
  ]);
  for (const one of await cards.all()) assert(await fits(one));
  await views("board", map, needs);
  const card = (text) =>
    needs.locator(":scope > div").filter({ hasText: text });
  assert.equal(await card("Convert cups to grams").count(), 1);
  assert.equal(await card("#34 · Taster").count(), 0);
  const total = async () => Number((await toBoard.innerText()).match(/\d+/)[0]);
  // Only a workflow that stopped has the button.
  assert.equal(await button("Resume Convert cups to grams").count(), 0);
  await button("Resume Remember the last portion size").click();
  await page.getByText("Workflow resumed").waitFor();
  assert.equal(
    await board
      .getByRole("button", { name: "Resume Remember the last portion size" })
      .count(),
    0,
  );
  const before = await total();
  await card("Keep the screen on").getByRole("button").first().click();
  await now.getByText("Workflow stopped").waitFor();
  await openMore();
  await now.getByRole("button", { name: "Dismiss", exact: true }).click();
  await button("Dismiss").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  assert.equal(await card("Keep the screen on").count(), 0);
  await button("Dismiss Convert cups to grams").click();
  await card("Convert cups to grams").waitFor({ state: "detached" });
  // Their agents do not come in their place.
  assert.equal(await total(), before - 2);

  // A notification and the search open the task too.
  await visit("open/Workflow%3A10000000-0000-4000-8000-000000000002");
  await dialog
    .getByRole("heading", { name: "Convert cups to grams" })
    .waitFor();
  await now.getByText("Ready for you").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await dialog.getByLabel("Search").fill("Workflow:10000000");
  await dialog.locator(".row").filter({ hasText: "Print a shopping" }).click();
  await now.getByText("Reviewing #42").waitFor();
  await page.keyboard.press("Escape");
  await button("Overview").click();
  await narrow();
  assert(await fits(map));
  await wide();

  // One that compares the code with a design starts only with one.
  await tab("recipes");
  await adding.selectOption({ label: "Inspector" });
  await reviewers("Taster", "Stopwatch", "Inspector");
  await trigger(opens)
    .getByText("Inspector starts only for a task with a design")
    .waitFor();
  await views("architecture", map, trigger(opens));
  await start();
  const inspector = wanted.getByLabel("Inspector");
  const designing = dialog.getByRole("switch", { name: "Start with a design" });
  const leftOut = dialog.getByText(
    "Inspector is left out, because this task has no design.",
  );
  assert.equal(await inspector.isChecked(), false);
  assert(await taster.isChecked());
  await leftOut.waitFor();
  await views("architecture-left-out", dialog, wanted);
  await designing.check();
  assert(await inspector.isChecked());
  assert.equal(await leftOut.count(), 0);
  await dialog
    .getByText("Inspector reviews only if you approve the design.")
    .waitFor();
  await views("architecture-with-design", dialog, wanted);
  await button("See the full prompts").click();
  await dialog
    .getByRole("tab", { name: "Review · Inspector", exact: true })
    .click();
  assert.deepEqual(
    [
      ...new Set(
        await dialog
          .getByRole("tabpanel", { name: "Review · Inspector" })
          .locator("mark")
          .allInnerTexts(),
      ),
    ].sort(),
    [
      "<commit of the pull request>",
      "<how to read the approved design>",
      "<new or shared>",
      "<number of the pull request>",
    ],
  );
  await dialog
    .getByText(
      "marked in the prompts: the name of the file of the design, how to read the approved design, the number of the pull request, its commit, the findings and whether the worktree of a reviewer is new or shared.",
    )
    .waitFor();
  await button("Back").click();
  // It follows the switch until the owner chooses for this task.
  await designing.uncheck();
  assert.equal(await inspector.isChecked(), false);
  await inspector.focus();
  await page.keyboard.press("Space");
  assert(await inspector.isChecked());
  assert.equal(await leftOut.count(), 0);
  await designing.check();
  assert(await inspector.isChecked());
  assert.equal(await dialog.getByText("only if you approve").count(), 0);
  await designing.uncheck();
  assert(await inspector.isChecked());
  // A plan keeps that choice.
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await planCook();
  await planned.click();
  await button("Change").click();
  await inspector.waitFor();
  assert(await inspector.isChecked());
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await page.goto(base + "/?demo#projects/recipes");
  await start();
  await inspector.click();
  await inspector.click();
  await designing.check();
  assert.equal(await inspector.isChecked(), false);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  // Alone, it leaves a task without a design without a review.
  await tabs.getByText("Workflow").click();
  await remove("Taster").click();
  await remove("Stopwatch").click();
  await reviewers("Inspector");
  await start();
  await dialog.getByText("Nobody reviews.").waitFor();
  await leftOut.waitFor();
  assert.deepEqual(await team(), [
    "Cook opens the pull request",
    "Reviewers for this task Inspector review",
    "You merge",
  ]);
  await views("architecture-alone", dialog, wanted);
  await designing.check();
  await dialog.getByText("Nobody reviews.").waitFor({ state: "detached" });
  await dialog.getByText("fixes the findings").waitFor();
  await button("Cancel").click();
  await page.keyboard.press("Escape");

  // Deleting a bot says which trigger loses it. The tasks keep its name.
  await tab("recipes");
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Taster" }).first().click();
  await button("Delete").click();
  await dialog
    .getByText(/“A pull request opens” of the workflow keeps only its other/)
    .waitFor();
  await views("delete", dialog);
  await button("Delete bot").click();
  await tabs.getByText("Workflow").click();
  await reviewers("Stopwatch");
  await tabs.getByText("Tasks").click();
  await map.getByText("Print a shopping list").first().click();
  await openLine("Steps");
  await list.getByText("Taster · Review the change", { exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // The switch of the planned agents pauses the workflows too.
  await button("Agents").click();
  await page
    .getByRole("switch", { name: /^Start planned agents/ })
    .scrollIntoViewIfNeeded();
  await map.getByText("It also pauses every workflow and every plan").waitFor();
  await shot("agents-dark");
  // A task says so before its next step, and links to the switch.
  const starts = page.getByRole("switch", { name: /^Start planned agents/ });
  await starts.click();
  await map.getByText("Paused", { exact: true }).waitFor();
  await page.evaluate(() => {
    location.hash = "#projects/recipes/tasks/example%2Frecipes%2332";
  });
  await now.getByText("so the next step does not start by itself").waitFor();
  await now.getByRole("link", { name: "Agents" }).click();
  await starts.waitFor();
  assert.equal(await starts.isChecked(), false);
});

// Outside the demo: what the page sends, and what it does when Ducky cannot answer.
await prove(async (tools) => {
  const { page, base, map, dialog, button, tabs, shot } = tools;
  const { narrow, wide, fits, now, newAgent, openLine, openMore } = tools;
  const root = "/work/app";
  const id = "11111111-1111-4111-8111-111111111111";
  const coder = bot(root, "Coder");
  const checker = bot(root, "Checker", { kind: "reviewer", comments: true });
  const second = bot(root, "Second", { kind: "reviewer", comments: true });
  const saved = {
    ...{ sourceId: root, on: true, openPR: false },
    ...{ review: [checker.id, second.id], fix: "author" },
  };
  const task = {
    ...{ id: "42", title: "Sample task", url: "" },
    projects: [{ id: "7", name: "Backlog" }],
  };
  const server = { posts: [], workflows: { saved: [saved], runs: [] } };
  const project = withServices({
    ...{ id, name: "Backlog", repository: "example/app", sourceId: root },
    ...{ workspaceId: root, workspaceName: "Base" },
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  const overview = () => ({
    ...{ agents: [], prs: [], issues: [], errors: {}, csrf: "proof" },
    tasks: server.tasks ?? [task],
    bots: server.bots ?? [coder, checker, second],
    projects: server.projects ?? [project],
    unavailable: server.unavailable,
    workflows: server.workflows,
    ...{ assignments: server.assignments, plans: server.plans },
    sources: server.sources ?? [
      {
        ...{ id: root, name: "App", repository: "example/app" },
        ...{ orchestrators: ["paseo"], canStart: true },
        ...{ workspaceCount: 1, workspaces: [{ id: root, name: "Base" }] },
      },
    ],
  });
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const refuse = (error) => route.fulfill({ status: 409, json: { error } });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      server.posts.push([pathname, body]);
      if (server.answer) return server.answer.then(refuse);
      if (server.refused) return refuse(server.refused);
      server.accept?.();
      return route.fulfill({
        json: {
          assignment: {
            ...body,
            status: "started",
            createdAt: "2026-01-01T00:00:00Z",
          },
        },
      });
    }
    if (pathname === "/api/models") return route.fulfill({ json: [] });
    if (pathname === "/api/accounts")
      return route.fulfill({
        json: {
          accounts: [{ id: "one", name: "One", usable: true }],
          sourceId: root,
        },
      });
    if (pathname.endsWith("/commenter"))
      return server.unread
        ? refuse("Ducky could not read your GitHub account.")
        : route.fulfill({
            json: { account: "sample-owner", audience: "private" },
          });
    if (pathname.endsWith("/start"))
      return server.noBase
        ? refuse("Git did not answer.")
        : route.fulfill({
            json: { commit: "a".repeat(40), latest: true, base: "trunk" },
          });
    if (pathname.includes("/tasks/"))
      return route.fulfill({ json: { task, prs: [] } });
    return route.fulfill({ json: overview() });
  });
  const open = async (state = {}) => {
    Object.assign(server, { unread: false, noBase: false, posts: [] }, state);
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    await openMore();
    await newAgent.click();
    await follow.waitFor();
  };
  const launch = button("Start Coder");
  const follow = dialog.getByRole("switch", { name: followed });

  // Without the account, no reviewer starts in silence. The task can start alone.
  await open({ unread: true });
  await dialog.getByText("Ducky could not read your GitHub").waitFor();
  assert(await launch.isDisabled());
  await shot("no-account-dark");
  await follow.uncheck();
  await launch.click({ trial: true });
  await follow.check();
  server.unread = false;
  await button("Retry").click();
  await launch.click({ trial: true });
  await open({ noBase: true });
  await dialog.getByText("Git did not answer.").waitFor();
  assert(await launch.isDisabled());
  await dialog.getByText("The next steps are not ready.").waitFor();
  server.noBase = false;
  await button("Retry").click();
  await launch.click({ trial: true });
  const steps = dialog.getByRole("list", { name: "Next steps" });
  assert.match(
    await steps.getByRole("listitem").first().innerText(),
    /^You\s+open the pull request$/,
  );

  // A retry sends the same steps, so that none starts twice.
  server.refused = "The workflow changed. Check the next steps again.";
  await launch.click();
  await dialog.getByText(server.refused).waitFor();
  server.refused = undefined;
  await launch.click();
  await page.getByText("Agent launched").waitFor();
  const [first, again] = server.posts.map(([, body]) => body);
  assert.deepEqual(first, again);
  const { review, fix, open: asks } = first.workflow;
  assert.equal(asks, undefined);
  assert.deepEqual(
    review.map((r) => r.bot.id),
    [checker.id, second.id],
  );
  for (const { comments } of review)
    assert.deepEqual(comments, {
      account: "sample-owner",
      audience: "private",
    });
  assert.equal(fix.profile, "findings-fixer");
  assert.equal(
    new Set([first, ...review, fix].map((r) => r.requestId)).size,
    4,
  );

  // Only the approval of the design starts who compares the code with it, unless the
  // owner chose it.
  const sage = bot(root, "Sage", { kind: "architect" });
  const inspector = bot(root, "Inspector", {
    ...{ kind: "architect", comments: true },
  });
  const { workflows } = server;
  server.bots = [coder, checker, sage, inspector];
  server.workflows = {
    saved: [{ ...saved, review: [checker.id, inspector.id] }],
    runs: [],
  };
  const reviewOf = async (clicks) => {
    await open();
    await dialog.getByRole("switch", { name: "Start with a design" }).check();
    await mate(dialog, "Sage").check();
    const box = dialog.getByRole("checkbox", { name: "Inspector" });
    for (let n = 0; n < clicks; n++) await box.click();
    await button("Start Sage").click();
    await page.getByText("Design started").waitFor();
    const [path, { type, build }] = server.posts[0];
    assert.deepEqual([path, type], ["/api/designs", "start"]);
    return build.workflow.review.map((r) => [r.bot.id, r.withDesign]);
  };
  assert.deepEqual(await reviewOf(0), [
    [checker.id, undefined],
    [inspector.id, true],
  ]);
  assert.deepEqual(await reviewOf(1), [[checker.id, undefined]]);
  assert.deepEqual(await reviewOf(2), [
    [checker.id, undefined],
    [inspector.id, undefined],
  ]);
  Object.assign(server, { workflows, bots: undefined });

  // A change that Ducky refuses is not shown as saved.
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + id);
  await tabs.getByText("Workflow").click();
  const { opening } = parts(map);
  server.refused = "Enable this project first.";
  await opening.click();
  await map.getByText(server.refused).waitFor();
  assert.equal(await opening.isChecked(), false);

  // Without bots, a workflow that is on can still be turned off.
  server.refused = undefined;
  server.bots = [];
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + id);
  await tabs.getByText("Workflow").click();
  const { toggle } = parts(map);
  assert(await toggle.isChecked());
  await toggle.click();
  await page.getByText("Workflow saved").waitFor();
  assert.equal(server.posts.at(-1)[1].workflow.on, false);
  server.bots = undefined;

  // One reviewer works, and the other one waits.
  const waits = (note, by) => ({
    saved: [],
    runs: [
      {
        ...{
          id: checker.id,
          projectId: id,
          taskId: "42",
          title: "Sample task",
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        steps: [
          { id: "review", by: checker.id, requestId: id, review: "working" },
          {
            ...{ id: "review", by: second.id, requestId: second.id },
            review: "waiting",
          },
        ],
        state: {
          ...{ kind: "waiting", step: "review", note },
          queue: { since: "2026-01-01T00:00:00.000Z", by },
        },
      },
    ],
  });
  for (const [note, label, by] of [
    ["3 of 3 agents are running on this Mac.", "Waiting for room", "mac"],
    [
      "2 of 2 agents are running in this project.",
      "Waiting for room",
      "project",
    ],
    ["Ducky cannot check Paseo.", "Waiting to start"],
  ]) {
    server.workflows = waits(note, by);
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    const line = (await openLine("Steps"))
      .locator("ol > li")
      .filter({ hasText: "Second" });
    await line.getByText(label, { exact: true }).waitFor();
    await dialog.getByText(note).waitFor();
    assert.equal(
      await dialog.getByRole("link", { name: "Change this limit" }).count(),
      by ? 1 : 0,
    );
  }
  await shot("waiting-dark");

  // The workflow of a project that is gone still opens, and can be dismissed.
  const run = "22222222-2222-4222-8222-222222222222";
  server.refused = undefined;
  server.projects = [];
  server.tasks = [];
  server.workflows = {
    saved: [],
    runs: [
      {
        ...{ id: run, projectId: id, taskId: "42", title: "Sample task" },
        createdAt: "2026-01-01T00:00:00.000Z",
        steps: [
          { id: "code", requestId: run },
          { id: "open", by: "you" },
        ],
        state: {
          kind: "stopped",
          step: "code",
          reason: "Its project is gone.",
        },
      },
    ],
  };
  await page.goto("about:blank");
  await page.goto(base + "/#open/Workflow%3A" + run);
  await dialog.getByText("Its project is gone.").waitFor();
  await shot("gone-dark");
  await openMore();
  await dialog.getByRole("button", { name: "Dismiss", exact: true }).click();
  await page.getByText("Workflow dismissed").waitFor();
  assert.deepEqual(server.posts.at(-1), [
    "/api/workflows",
    { type: "dismiss", id: run },
  ]);

  // One whose project is not found for some minutes needs the owner, and only waits.
  const [stopped] = server.workflows.runs;
  const note =
    "This project is unavailable. Git gave no address for this project, and you linked example/app. Check the origin of its checkout. Then the workflow continues by itself.";
  const waiting = { kind: "waiting", step: "code", note };
  const listed = map
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: /^Workflows without a project/ }),
    })
    .locator(".session");
  const projects = async (state) => {
    server.workflows = { saved: [], runs: [{ ...stopped, state }] };
    await page.goto("about:blank");
    await page.goto(base + "/#projects");
    await map.getByText("Not available", { exact: true }).waitFor();
  };
  server.unavailable = [
    {
      ...{ id, name: "Backlog", sourceId: root },
      ...{ reason: "repository", detail: "Git gave no address." },
      repository: "example/app",
    },
  ];
  const at = "2026-01-01T00:05:00.000Z";
  // This project has no page, so the list of the projects shows it.
  await projects({ ...waiting, project: "missing" });
  await listed.getByText("Waits for you").waitFor();
  await listed.getByText("Git gave no address for this project").waitFor();
  assert.equal(await map.getByRole("button", { name: /^Dismiss/ }).count(), 0);
  await shot("project-missing-dark");
  await narrow();
  assert(await fits(map));
  await shot("project-missing-phone");
  await wide();
  await listed.getByRole("button").first().click();
  await dialog.getByText("Waits for you").first().waitFor();
  await projects({ ...waiting, project: "checking" });
  assert.equal(await listed.count(), 0);
  // So does the one of a project that the owner removed, also the last project.
  server.unavailable = [];
  for (const sources of [undefined, []]) {
    server.sources = sources;
    server.workflows = { saved: [], runs: [stopped] };
    await page.goto("about:blank");
    await page.goto(base + "/#projects");
    await listed.getByText("Workflow stopped").waitFor();
    await button("Resume Sample task").waitFor();
  }

  // The project is back, with its page.
  const known = {
    projects: undefined,
    tasks: undefined,
    sources: undefined,
    unavailable: undefined,
  };
  Object.assign(server, known);
  await page.goto("about:blank");
  await page.goto(base + "/#projects");
  await map.locator(".project-card").getByText("Backlog").first().waitFor();
  assert.equal(await listed.count(), 0);
  const attention = async (state) => {
    server.workflows = { saved: [], runs: [{ ...stopped, state }] };
    await page.goto("about:blank");
    await page.goto(base);
    await tools.attention("Backlog");
  };

  // The page says which stop it resumes, and shows a refusal.
  const reason = "The agent failed.";
  await attention({ kind: "stopped", step: "code", reason, at });
  server.refused = "This workflow changed. Check it again.";
  await button("Resume Sample task").click();
  await page.getByText(server.refused).waitFor();
  assert.deepEqual(server.posts.at(-1), [
    "/api/workflows",
    { type: "resume", id: run, at },
  ]);
  server.refused = undefined;
  await attention({ kind: "stopped", step: "code", reason, at, closed: true });
  await button("Dismiss Sample task").waitFor();
  assert.equal(await button("Resume Sample task").count(), 0);

  // After a restore, a step may run twice, so the page asks first.
  const views = viewsOf(tools);
  const pull = {
    number: 42,
    url: "https://github.com/example/app/pull/42",
  };
  const restored = (unsure, more) => ({
    ...stopped,
    steps: [
      { id: "code", by: coder.id, requestId: run },
      { id: "open", by: "author", requestId: coder.id },
      { ...{ id: "review", by: checker.id }, review: "waiting" },
      { id: "fix", by: "author", requestId: second.id },
    ],
    state: {
      kind: "stopped",
      step: unsure[0],
      reason: restoredReason(unsure),
      at,
    },
    unsure,
    ...more,
  });
  const visit = async (hash, state, from = base) => {
    Object.assign(server, { posts: [], accept: undefined }, state);
    await page.goto("about:blank");
    await page.goto(from + "/#" + hash);
  };
  const runs = (...list) => ({ workflows: { saved: [], runs: list } });
  const asking = dialog.getByRole("heading", { name: "Resume this workflow?" });
  const twice = dialog.getByRole("list", { name: "May run twice" });
  const confirm = dialog.getByRole("button", { name: "Resume", exact: true });
  const back = () => asking.waitFor({ state: "detached" });
  const request = ["/api/workflows", { type: "resume", id: run, at }];

  // From its card, without the launch and the pull request, on this Mac and on a paired
  // device.
  const device = await pairedDevice(page, base);
  for (const from of [base, device]) {
    await visit("projects/" + id, runs(restored(["open"])), from);
    await map.getByRole("button", { name: /^Board/ }).click();
    const needs = map.locator(".board > div").first();
    await needs.getByText("Ducky was restored from a copy").waitFor();
    await needs.getByText("“Open the pull request”").waitFor();
    if (from === base) await views("restored-board", map, needs);
    await button("Resume Sample task").click();
    await asking.waitFor();
    assert.deepEqual(await twice.locator("li").allInnerTexts(), [
      "Open the pull request",
    ]);
    await dialog.getByText("this step. It may run twice").waitFor();
    await dialog
      .getByText("wrote the code. First check its conversation.", {
        exact: false,
      })
      .waitFor();
    await button("Cancel").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(server.posts, []);
    await button("Resume Sample task").click();
    server.accept = () => {
      const state = { kind: "waiting", step: "open" };
      server.workflows = { saved: [], runs: [{ ...stopped, state }] };
    };
    await confirm.click();
    await page.getByText("Workflow resumed").waitFor();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(server.posts, [request]);
    await button("Resume Sample task").waitFor({ state: "detached" });
  }

  // From its task, it says where to look, and returns there.
  const both = restored(["fix", "conflicts"], {
    pull,
    conflicts: { by: "author", requestIds: [] },
  });
  const launched = {
    ...{ requestId: run, projectId: id, taskId: "42", profile: "auto" },
    ...{ orchestrator: "orca", provider: "codex", status: "started" },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const task42 = "projects/" + id + "/tasks/42";
  await visit(task42, { ...runs(both), assignments: [launched] });
  await now.getByText("“Fix the findings”, “Fix the conflicts”").waitFor();
  await now.getByText("Ducky first names what may run twice").waitFor();
  assert.equal(await now.getByText("does not start again").count(), 0);
  await views("restored-task", dialog, now);
  await confirm.click();
  await asking.waitFor();
  assert.deepEqual(await twice.locator("li").allInnerTexts(), [
    "Fix the findings",
    "Fix the conflicts",
  ]);
  await dialog
    .getByText("check its conversation in Orca, and pull request #42.")
    .waitFor();
  await views("resume", dialog);
  await page.keyboard.press("Escape");
  await back();
  await now.getByText("Workflow stopped").waitFor();
  assert.deepEqual(server.posts, []);

  // A review starts agents, so it says to look for them, and not for a message.
  const looks = "that already review pull request #42, and for their comments";
  const resuming = async (unsure, more = { pull }) => {
    await visit(task42, runs(restored(unsure, more)));
    await confirm.click();
    await asking.waitFor();
    assert.deepEqual(
      await twice.locator("li").allInnerTexts(),
      unsure.map((step) => stepNames[step]),
    );
  };
  await resuming(["review"]);
  await dialog.getByText(looks).waitFor();
  assert.equal(await dialog.getByText("message to the agent").count(), 0);
  await views("resume-review", dialog);
  await resuming(["review"], {});
  await dialog.getByText("already review its pull request, and").waitFor();
  await resuming(["open", "review"]);
  await dialog.getByText(looks).waitFor();
  await dialog.getByText("The other step is a message to the agent").waitFor();
  await resuming(["open", "review", "fix"]);
  await dialog.getByText(looks).waitFor();
  await dialog
    .getByText("Each other step is a message to the agent that wrote the code.")
    .waitFor();
  await dialog
    .getByText("check its conversation in Orca, and pull request #42.")
    .waitFor();
  await views("resume-both", dialog);
  await visit(task42, runs(both));

  // A refusal stays in the dialog, and nothing is resumed.
  await confirm.click();
  await asking.waitFor();
  server.refused = "This workflow changed. Check it again.";
  await confirm.click();
  await dialog.getByRole("alert").getByText(server.refused).waitFor();
  assert(await asking.isVisible());
  await views("resume-refused", dialog);
  server.refused = undefined;
  server.accept = () => {
    const state = { kind: "waiting", step: "fix" };
    const { unsure: _, ...rest } = both;
    server.workflows = { saved: [], runs: [{ ...rest, state }] };
  };
  await confirm.click();
  await back();
  await now.getByText("Fixing the findings").waitFor();
  assert.deepEqual(server.posts, [request, request]);

  // Another page came on screen meanwhile. The refusal is a notice there.
  await visit(task42, runs(both));
  await confirm.click();
  await asking.waitFor();
  let refuseNow;
  server.answer = new Promise((resolve) => (refuseNow = resolve));
  await confirm.click();
  await dialog
    .getByRole("button", { name: "Resume", disabled: true })
    .waitFor();
  await page.evaluate(() => {
    location.hash = "#agents";
  });
  await dialog.waitFor({ state: "detached" });
  refuseNow("Ducky did not resume it.");
  await page
    .getByRole("status")
    .getByText("Ducky did not resume it.")
    .waitFor();
  assert.equal(await dialog.count(), 0);
  server.answer = undefined;

  // The details of a workflow whose task is not listed ask too, and come back.
  await visit("open/Workflow%3A" + run, { ...runs(both), tasks: [] });
  await now.getByText("Workflow stopped").waitFor();
  await confirm.click();
  await asking.waitFor();
  await button("Cancel").click();
  await back();
  await now.getByText("Workflow stopped").waitFor();

  // While the starts are paused, a task says so before its next step, once.
  const cause =
    "It was restored from a copy, and cannot tell what it already started. Check your tasks first.";
  const plans = { paused: true, reason: cause, list: [] };
  const goes = (state) => {
    const { unsure: _, ...rest } = both;
    return runs({ ...rest, state: { kind: "waiting", ...state } });
  };
  const pausedLine = dialog.getByText(/planned starts are paused/i);
  await visit(task42, { ...known, plans, ...goes({ step: "code" }) });
  await pausedLine.waitFor();
  await now.getByText("Writing the code").waitFor();
  await views("paused-next", dialog, now);
  await visit(task42, goes({ step: "open", note: pausedNote }));
  await now.getByRole("link", { name: "Agents" }).waitFor();
  assert.equal(await pausedLine.count(), 1);
  await views("paused-held", dialog, now);
  // The next step is for the owner, or nothing is paused.
  for (const state of [
    goes({ step: "open", you: true, note: "Choose Open PR." }),
    { ...goes({ step: "code" }), plans: { paused: false, list: [] } },
  ]) {
    await visit(task42, state);
    await (await openLine("Steps")).locator("ol > li").first().waitFor();
    assert.equal(await pausedLine.count(), 0);
  }

  // The link leads to the switch, which says why Ducky paused the starts itself.
  await visit(task42, { plans, ...goes({ step: "code" }) });
  await now.getByRole("link", { name: "Agents" }).click();
  await dialog.waitFor({ state: "detached" });
  const why = map.getByText("Ducky paused the planned starts itself.");
  await why.getByText(cause).waitFor();
  const toggleStarts = map.getByRole("switch", {
    name: /^Start planned agents/,
  });
  await views("paused-by-ducky", map, toggleStarts);
  server.accept = () => {
    server.plans = { paused: false, list: [] };
  };
  await toggleStarts.click();
  await why.waitFor({ state: "detached" });
  assert(await toggleStarts.isChecked());
  assert.deepEqual(server.posts, [
    ["/api/plans", { type: "pause", paused: false }],
  ]);
});
