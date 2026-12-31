import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import {
  countWords,
  defaultFormat,
  opinionMessage,
  wordLimit,
} from "../shared/designs.ts";
import { launchBranch } from "../shared/launch.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn, said, sends, tryAgain } from "./lib/clicks.mjs";
import { later, openLine, pairedDevice } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { useTheme, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const start = "Start with a design";

// The form, and the design of a task until its builder works.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, pickBot, mate, map, nav, tabs } = demo;
  const { adjust, readPrompt, field, shot } = demo;
  const { now, newAgent, openLine, openMore } = demo;
  const views = viewsOf(demo);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const recipe = (number) =>
    visit(`projects/recipes/tasks/example%2Frecipes%23${number}`);
  const form = async (task) => {
    await tabs.getByText("Tasks", { exact: false }).first().click();
    await map.getByText(task).click();
    await another();
  };
  const another = async () => {
    await openMore();
    await newAgent.click();
  };
  const toggle = dialog.getByRole("switch", { name: start });
  const line = dialog.getByRole("list", { name: "Design" });
  const people = async () =>
    (await line.getByRole("listitem").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    );
  const known = dialog.getByRole("textbox", { name: /should know\?/ });
  const direction = dialog.getByRole("textbox", { name: /^Which direction/ });
  const panel = dialog.getByRole("region", { name: "Design" });
  const focused = (at) => at.evaluate((el) => el === document.activeElement);

  // The workflow has an Architect, so it is on, and the owner can turn it off for one task.
  // The designer is not one of those who take the task.
  await recipe(31);
  await another();
  assert.equal(await mate("Sage").count(), 0);
  assert.equal(await toggle.count(), 0);
  await pickBot("Cook");
  assert(await toggle.isChecked());
  await toggle.uncheck();
  await views("off");
  // The two texts never mix.
  await known.fill("Use whole numbers.");
  await toggle.check();
  assert.deepEqual(await people(), [
    "Sage writes the design",
    "Chief of Staff reads and approves it",
    "Cook builds from it",
  ]);
  assert.equal(await known.count(), 0);
  await dialog.getByText("Which direction should Sage take?").waitFor();
  assert.equal(await direction.inputValue(), "");
  assert.equal(
    await direction.getAttribute("placeholder"),
    "The approach you expect, or one to avoid…",
  );
  await direction.fill("Round to what a kitchen can measure.");
  await views("on");
  await toggle.uncheck();
  assert.equal(await known.inputValue(), "Use whole numbers.");
  await button("Start Cook").waitFor();
  await toggle.check();
  assert.equal(
    await direction.inputValue(),
    "Round to what a kitchen can measure.",
  );

  // Details has the setup of both, and both can wait for later.
  await adjust();
  await dialog.getByLabel("Start later").waitFor();
  for (const name of ["Sage writes the design", "Cook builds from it"])
    await dialog
      .getByRole("group", { name })
      .getByRole("combobox", { name: "Model" })
      .waitFor();
  await views("details");

  // Each prompt is there, and what Ducky fills in is marked.
  await button("See the full prompts").click();
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), [
    "Design",
    "Build",
    "Open PR",
    "Review · Taster",
    "Review · Stopwatch",
    "Fix findings",
    "Fix conflicts",
  ]);
  await dialog
    .getByText(
      "Ducky adds only what is marked in the prompts: the name of the file of the design, the number of the pull request, its commit, the findings, the address of Ducky, the key of this task, the key for the name of the branch, the name of the branch on the code service and whether the worktree of a reviewer is new or shared.",
    )
    .waitFor();
  const marks = dialog.getByRole("tabpanel").locator("mark");
  assert.deepEqual(
    [...new Set(await marks.allInnerTexts())],
    ["<file of the design>"],
  );
  await views("prompts");
  await button("Back").click();
  const design = await readPrompt("Design");
  assert(design.includes(defaultFormat));
  assert.match(design, /direction of the owner:\s+Round to what a kitchen/);
  assert(!design.includes("Use whole numbers."));
  const build = await readPrompt("Build");
  assert.match(build, /Then read the tech design in `<file of the design>`/);
  assert(!/kitchen|whole numbers/.test(build));
  console.log("the form keeps two texts, and shows the prompts of both bots");

  // The whole start needs no mouse, and two clicks start one designer.
  await recipe(31);
  await another();
  await mate("Cook").focus();
  await page.keyboard.press("Space");
  // What Cook does is between them.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert(await focused(toggle));
  await page.keyboard.press("Space");
  await line.waitFor({ state: "detached" });
  await page.keyboard.press("Space");
  await line.waitFor();
  await mate("Sage").waitFor();
  await button("Start Sage").click({ trial: true });
  await button("Start Sage").focus();
  await page.keyboard.press("Enter");
  await openLine("Design");
  await panel.getByText("Writing the design", { exact: true }).waitFor();
  await openLine("Agents");
  assert.equal(await dialog.locator(".session:not(.task-talk *)").count(), 1);
  await panel.getByText("You can approve the design once Sage").waitFor();
  assert.equal(await button("Approve and start Cook").count(), 0);
  await panel.getByRole("button", { name: "Stop here" }).waitFor();
  // The Chief of Staff reads it, and the owner need not wait.
  await later(panel.getByText("Chief of Staff reads the design"));
  await panel.getByText("specs/scale-a-recipe-for-more-people.md").waitFor();
  await panel.getByText("You need not wait for the Chief of").waitFor();
  await panel.getByText("Cook gets exactly this version.").waitFor();
  await button("Approve and start Cook").dblclick();
  await panel.getByText(/^Design approved/).waitFor();
  await now.getByText("Writing the code").waitFor();
  assert.equal(await dialog.locator(".session:not(.task-talk *)").count(), 2);
  // The form is as before for the next start.
  await another();
  await pickBot("Cook");
  assert(await toggle.isChecked());
  assert.equal(await direction.inputValue(), "");
  console.log("one designer starts, then one builder, after one decision");

  // The task that waits is there once, and leads to its design.
  await visit("projects/recipes/board");
  const needs = demo.board.locator(":scope > div").filter({
    has: page.getByRole("heading", { name: /^Needs you/ }),
  });
  const waiting = needs
    .getByRole("button")
    .filter({ hasText: "Plan the meals of a week" });
  await waiting.getByText("Design to review").waitFor();
  assert.equal(await waiting.count(), 1);
  assert.equal(
    await needs
      .getByRole("button")
      .filter({ hasText: /what is left|from a photo/ })
      .count(),
    0,
  );
  await waiting.click();
  await button("Read the design").click();
  await panel.getByRole("heading", { name: "To decide" }).waitFor();
  assert.equal(await panel.getByText(/words\./).count(), 0);
  assert.equal(await panel.getByRole("textbox").count(), 0);
  await panel.getByRole("button", { name: "Copy the path" }).waitFor();
  // Nothing opens in a tool that the demo does not have.
  assert.equal(await panel.getByText(/^Open/).count(), 0);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel.getByRole("button", { name: "Copy the text" }).click();
  await page.getByText("Design copied").waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /^Show one week at a time[\s\S]*\| Before \| After \|/,
  );
  await later(page.locator(".toast"), { state: "hidden" });
  await views("review");
  await useTheme(page, "dark");
  await button("Stop here").scrollIntoViewIfNeeded();
  await shot("review-end-dark");
  // The owner can also stop there.
  await button("Stop here").focus();
  await page.keyboard.press("Enter");
  await panel.getByText(/^Design stopped/).waitFor();
  assert.equal(await button("Approve and start Cook").count(), 0);
  await page.keyboard.press("Escape");
  await waiting.waitFor({ state: "detached" });
  await recipe(39);
  await openLine("Design");
  await panel.getByText("Writing the design", { exact: true }).waitFor();
  await views("working");
  await recipe(40);
  await openLine("Design");
  await panel.getByText(/^Design approved/).waitFor();
  await panel.getByText("Read the approved design").click();
  await panel.getByText("One photo of the page must be enough.").waitFor();
  await views("approved");
  // Its question is on the design too. A decision of the owner ends it.
  await recipe(58);
  await openLine("Design");
  await panel.getByText("Needs you", { exact: true }).first().waitFor();
  // Its steps say where it waits.
  await panel
    .getByRole("listitem")
    .filter({ hasText: "Write the design" })
    .getByText("Needs you", { exact: true })
    .waitFor();
  await panel.getByText("Who says how hard a recipe is?").waitFor();
  await views("asks");
  await panel.getByRole("button", { name: "without a design" }).click();
  await now.getByText("Writing the code").waitFor();
  assert.equal(await dialog.getByText("Needs you").count(), 0);
  await openLine("Decisions");
  const history = dialog.getByRole("region", { name: "Blocked agents" });
  await history.getByText("No answer was sent").waitFor();
  await history.getByText("Write the design").waitFor();
  await views("asked-before");
  // Its panel is the same where its project is not on screen.
  await visit("overview");
  await demo.openTask("Import a recipe from a photo");
  await openLine("Design");
  await panel.getByText(/^Design approved/).waitFor();
  console.log(
    "the design is on its task while it works, waits and is approved",
  );

  // The Chief of Staff approves a design. The owner sees when and why, and the builder
  // starts without them.
  await recipe(31);
  await another();
  await pickBot("Cook");
  await button("Start Sage").click();
  await openLine("Design");
  await later(panel.getByText("Chief of Staff reads the design"));
  const steps = panel.getByRole("list", { name: "Steps until the code" });
  assert.match(
    (await steps.innerText()).replace(/\s+/g, " "),
    /Write the design .*Sage.* Approve the design .*Chief of Staff.* Write the code .*Cook/,
  );
  await panel.getByText("Read the steps for the builder").click();
  await panel.getByRole("heading", { name: "Files" }).waitFor();
  await views("reads");
  await later(panel.getByText(/^Design approved/), { within: 9000 });
  await now.getByText("Writing the code").waitFor();
  const events = await openLine("History");
  await events.getByText("The Chief of Staff approved the design").waitFor();
  await events.getByText("It solves the task, and each step").waitFor();
  const done = await openLine("Steps");
  assert.match(
    (await done.innerText()).replace(/\s+/g, " "),
    /Write the design .*Sage.* Approve the design .*Chief of Staff.* Write the code .*Cook/,
  );
  await done.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await views("steps");
  // A task of the same workflow without a design says why.
  await recipe(50);
  const without = await openLine("Steps");
  await without.getByText("Without a design").waitFor();
  await without.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await views("without");
  // The owner has the last question, and can ask for changes.
  await recipe(38);
  await openLine("Design");
  await panel.getByText("Should a past week stay for eight").first().waitFor();
  await panel.getByText("The Chief of Staff suggests this.").waitFor();
  await panel.getByText("Ask for changes").click();
  const wish = panel.getByRole("textbox", { name: /^What should Sage change/ });
  assert(await button("Send to Sage").last().isDisabled());
  await wish.fill("Keep a past week for a year.");
  await wish.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await views("ask-changes");
  await button("Send to Sage").last().dblclick();
  await panel.getByText("Changing the design", { exact: true }).waitFor();
  await later(panel.getByText("Keep a past week for a year."));
  await panel.getByText("Chief of Staff reads the design").waitFor();
  console.log("the Chief of Staff approves a design, or the owner decides");

  // A start with a design can wait for a time. Its card says who does what.
  await recipe(31);
  await another();
  await pickBot("Cook");
  await direction.fill("Round to what a kitchen can measure.");
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await button("Plan Sage").click();
  const card = dialog.locator(".plan-card");
  await card.getByText("Sage writes a design first.").waitFor();
  await card.getByText("The Chief of Staff approves it.").waitFor();
  await views("planned");
  console.log("a start with a design can wait for a time");

  // The opinion of a teammate is below its design, and the owner can send it.
  const opinion = panel.getByRole("region", { name: "Second opinion" });
  const askFor = panel.getByRole("button", {
    name: "Ask for a second opinion",
  });
  const approve = button("Approve and start Cook");
  // Here the owner chose to approve the designs.
  await visit("projects/recipes");
  await tabs.getByText("Workflow").click();
  const workflow = workflowIn(page);
  await workflow.line("Design").open();
  const approver = workflow.choice("Who approves the design?");
  await approver.value("You").click();
  await approver.is("You");
  await tabs.getByText("Tasks", { exact: false }).first().click();
  await map.getByText("Plan the meals of a week").click();
  await openLine("Design");
  await opinion.getByText("Critic", { exact: true }).waitFor();
  await opinion.getByText("Two readers can lose a meal.").waitFor();
  // One is enough for this version.
  assert.equal(await askFor.count(), 0);
  await approve.click({ trial: true });
  await opinion.getByRole("button", { name: "Copy the opinion" }).click();
  await page.getByText("Opinion copied").waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /^1\. \*\*Two readers can lose a meal\.\*\*/,
  );
  await later(page.locator(".toast"), { state: "hidden" });
  const inView = (at) =>
    at.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await inView(opinion);
  await views("opinion");
  // The owner sees the whole message first, and can still say no.
  const sending = opinion.getByRole("button", { name: "Send to Sage" });
  const confirm = opinion.getByRole("alertdialog", { name: "Send to Sage" });
  await sending.focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await confirm.locator("pre").innerText(),
    opinionMessage(
      "specs/plan-the-meals-of-a-week.md",
      "specs/plan-the-meals-of-a-week-opinion.md",
    ),
  );
  assert(await focused(confirm.getByRole("button", { name: "Cancel" })));
  await inView(confirm);
  await views("opinion-send");
  await page.keyboard.press("Enter");
  await confirm.waitFor({ state: "detached" });
  assert(await focused(sending));
  await sending.click();
  await confirm.getByRole("button", { name: "Send", exact: true }).dblclick();
  await opinion.getByText(/^Sent to Sage · /).waitFor();
  assert.equal(await sending.count(), 0);
  await panel.getByText("Changing the design", { exact: true }).waitFor();
  assert.equal(await approve.count(), 0);
  await later(panel.getByText("Design to review", { exact: true }));
  await panel.getByRole("heading", { name: "After the second" }).waitFor();
  await opinion
    .getByText("It is about an earlier version of the design.")
    .waitFor();
  await later(page.locator(".toast"), { state: "hidden" });
  await inView(opinion);
  await views("opinion-earlier");

  // The new version can get one too. Nothing starts before the click in the form.
  await askFor.click();
  await dialog.getByRole("heading", { name: "Plan the meals" }).waitFor();
  await dialog
    .getByText("recipes · example/recipes#38 · Second opinion about its design")
    .waitFor();
  await dialog.getByRole("group", { name: "Who challenges the" }).waitFor();
  assert(await mate("Critic").isChecked());
  assert.equal(await dialog.locator(".cards .mate").count(), 1);
  assert.equal(await dialog.getByRole("switch").count(), 0);
  await adjust();
  await dialog.getByText("It works in the worktree of the design.").waitFor();
  await dialog
    .getByText("A second opinion cannot be planned for later.")
    .waitFor();
  assert.equal(await dialog.getByText(/isolated worktree/).count(), 0);
  assert.equal(await dialog.getByLabel("Start later").count(), 0);
  await dialog.getByText("do not message the other agents of this").waitFor();
  await views("ask");
  await button("See the full prompts").click();
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), ["Start"]);
  assert.deepEqual(
    [...new Set(await marks.allInnerTexts())],
    ["<file of the design>", "<file of the opinion>"],
  );
  await dialog
    .getByText(
      "marked in the prompts: the name of the file of the design and the name of the file of the opinion.",
    )
    .waitFor();
  await views("ask-prompt");
  await button("Back").click();
  await button("Cancel").click();
  await opinion.getByText("earlier version of the design").waitFor();

  // From the overview too, the form returns to the design.
  await page.keyboard.press("Escape");
  await demo.openTask("Plan the meals of a week");
  await openLine("Design");
  await askFor.click();
  await button("Start Critic").dblclick();
  await panel.getByText("Getting a second opinion", { exact: true }).waitFor();
  await said(page, "Second opinion started");
  const wait =
    "You cannot approve the design while Critic works in its worktree.";
  await opinion.getByText(wait).waitFor();
  assert.equal(await approve.count(), 0);
  assert.equal(await askFor.count(), 0);
  await panel.getByRole("button", { name: "Stop here" }).waitFor();
  // The owner has nothing to do meanwhile.
  await page.keyboard.press("Escape");
  await demo.attention("recipes");
  const cardOf = (lane) =>
    demo.board
      .locator(":scope > div")
      .filter({ has: page.getByRole("heading", { name: lane }) })
      .getByText("Plan the meals of a week");
  await demo.board.getByText("#38 · Critic").waitFor();
  assert.equal(await cardOf(/^Needs you/).count(), 0);
  await demo.openTask("Plan the meals of a week");
  await openLine("Design");
  await opinion.getByRole("button", { name: "Stop Critic" }).click();
  await button("Confirm stop").click();
  await opinion.getByText("The teammate ended without an opinion.").waitFor();
  await approve.click({ trial: true });
  await askFor.click({ trial: true });
  await later(page.locator(".toast"), { state: "hidden" });
  await inView(opinion);
  await views("opinion-missing");
  // Without the opinion, the design starts its builder as before.
  await approve.click();
  await panel.getByText(/^Design approved/).waitFor();
  assert.equal(await opinion.count(), 0);
  console.log("a teammate challenges a design, and the owner still decides");

  // A project without a designer creates one, and the form keeps the rest.
  const task = "Update tracker blocking rules";
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await map.getByRole("button", { name: /^Architect/ }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "hidden" });
  await form(task);
  await pickBot("Implementer");
  await known.fill("Keep the old rules.");
  await toggle.check();
  await dialog
    .getByText("This needs an Architect, and this project has none.")
    .waitFor();
  await dialog.getByText("Create a bot for the design first.").waitFor();
  assert(await button("Start the designer").isDisabled());
  await direction.fill("Read the rules from one file.");
  await views("no-designer");
  await button("Create a bot").click();
  const format = field("Format of the design").or(
    dialog.getByRole("textbox", { name: "Format of the design" }),
  );
  assert.equal(await format.inputValue(), defaultFormat);
  assert.deepEqual(await field("Kind").locator("option").allInnerTexts(), [
    "Architect",
  ]);
  // Cancel returns to the button, and nothing is lost.
  await button("Cancel").click();
  assert(await focused(button("Create a bot")));
  await button("Create a bot").click();
  // It fits alone, but not with a long direction.
  await format.fill("Write one page.\n" + "Say it once more. ".repeat(230));
  await button("Create bot").click();
  await line.waitFor();
  assert(await focused(toggle));
  assert(await mate("Implementer").isChecked());
  assert.equal((await people())[0], "Formalizer writes the design");
  assert.equal(await direction.inputValue(), "Read the rules from one file.");
  assert.match(await readPrompt("Design"), /Write one page\./);
  // This project has no workflow, and the design does not need one.
  await button("See the full prompts").click();
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), [
    "Design",
    "Build",
  ]);
  await dialog
    .getByText(
      "marked in the prompts: the name of the file of the design, the address of Ducky and the key of this task.",
    )
    .waitFor();
  await button("Back").click();
  const text = await direction.inputValue();
  await direction.fill("Read one file. ".repeat(270));
  await dialog.getByText(/The prompt “Design” is \d+ characters/).waitFor();
  await dialog
    .getByText("Shorten the direction, the format of the design or the")
    .waitFor();
  assert(await button("Start Formalizer").isDisabled());
  await views("too-long");
  await direction.fill(text);
  await button("Start Formalizer").click({ trial: true });

  // Both work in one worktree, so another tool for one of them starts nothing.
  await adjust();
  const setup = dialog.getByRole("group", { name: "Formalizer writes the" });
  await setup.getByLabel("Orchestrator").selectOption("orca");
  await dialog
    .getByText("Formalizer uses Orca and Implementer uses Paseo.")
    .waitFor();
  await dialog.getByText("They need the same tool.").waitFor();
  assert(await button("Start Formalizer").isDisabled());
  await views("two-tools");
  await setup.getByLabel("Orchestrator").selectOption("paseo");
  await button("Start Formalizer").click({ trial: true });
  await toggle.uncheck();
  assert.equal(await known.inputValue(), "Keep the old rules.");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  console.log("a missing designer is created without losing the form");

  // Its form says when the format is too long, and brings the default one back.
  await tabs.getByText("Team").click();
  await map.getByRole("button", { name: /^Formalizer/ }).click();
  await dialog.getByText("Write one page.").waitFor();
  await button("Change").click();
  assert.match(await format.inputValue(), /^Write one page\./);
  await format.fill("Say it once more. ".repeat(500));
  await dialog.getByText(/The prompt of a design is \d+ characters/).waitFor();
  assert(await button("Save bot").isDisabled());
  await views("format-too-long");
  await format.fill(" ");
  await dialog.getByText("Write a format, or use the default one.").waitFor();
  assert(await button("Save bot").isDisabled());
  await button("Use the default format").click();
  assert.equal(await format.inputValue(), defaultFormat);
  assert.equal(await button("Use the default format").count(), 0);
  await views("format");
  await button("Save bot").click();
  await map.getByRole("button", { name: /^Formalizer/ }).click();
  await dialog.getByText("The default format.").waitFor();
  await page.keyboard.press("Escape");
  // Another kind has no format.
  await button("New bot").click();
  assert.equal(await format.count(), 0);
  await field("Kind").selectOption({ label: "Architect" });
  await format.waitFor();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Second designer");
  await field("Orchestrator").selectOption("orca");
  await button("Create bot").click();
  await map.getByRole("button", { name: /^Second designer/ }).waitFor();
  // The owner chooses between several.
  await form(task);
  await pickBot("Implementer");
  await toggle.check();
  await dialog.getByText("Choose who writes the design.").waitFor();
  assert.equal(await line.count(), 0);
  await mate("Second designer").check();
  assert.equal((await people())[0], "Second designer writes the design");
  // Its tool is another one, so Details opens by itself.
  await dialog
    .getByText("Second designer uses Orca and Implementer uses Paseo.")
    .waitFor();
  await dialog
    .getByRole("group", { name: "Second designer writes the design" })
    .getByLabel("Orchestrator")
    .selectOption("paseo");
  await button("Start Second designer").click({ trial: true });
  await views("several");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Overview", exact: true }).waitFor();
  console.log("each designer has its own format, and the default one returns");
});

// The answers of a server whose file changes while the page is open.
await prove(
  async ({ page, base, dialog, button, shot, narrow, wide, fits }) => {
    const views = viewsOf({ page, dialog, shot, narrow, wide, fits });
    const synthetic = await answerOverview(page);
    const projectId = crypto.randomUUID();
    const sage = bot("p1", "Sage", { kind: "architect", picture: "turtle" });
    const cook = bot("p1", "Cook");
    const requestId = crypto.randomUUID();
    const task = { id: "123", title: "Synthetic task", url: "" };
    const versions = { first: "1".repeat(64), second: "2".repeat(64) };
    let orchestrator = "orca";
    let state = { kind: "review", version: versions.first, words: 2 };
    let opinion;
    let detail = {};
    let now = { text: "First version", version: versions.first };
    let failing = false;
    let refused;
    const sent = [];
    let reads = 0;
    // When the server last read everything, on the clock of the page.
    let refreshed = 0;
    let polls = 0;
    const shown = () => ({
      id: "33333333-3333-4333-8333-333333333333",
      ...{ projectId, taskId: task.id, title: task.title, state },
      ...{ path: "specs/synthetic-task.md", opinion },
      createdAt: new Date().toISOString(),
      designer: { agentId: "sample1", botId: sage.id, orchestrator },
      builder: { requestId, botId: cook.id },
    });
    const agent = () => ({
      ...{ ...synthetic.agents[0], orchestrator, status: "done" },
      canOpen: orchestrator === "orca",
      url: orchestrator === "paseo" ? synthetic.agents[0].url : undefined,
      branch: launchBranch(requestId),
    });
    const [sample] = synthetic.agents;
    synthetic.tasks = [task];
    synthetic.errors = {};
    synthetic.bots = [cook, sage];
    synthetic.projects = [
      withServices({
        ...{ id: projectId, name: "Example project", sourceId: "p1" },
        ...{ workspaceName: "Example", workspaceId: "demo" },
        repository: "example/android",
        tasks: { tracker: "asana", kind: "project", id: "345" },
      }),
    ];
    // Each request brings the time of the page, which can reload before the answer.
    await page.addInitScript(() => {
      const send = window.fetch;
      window.fetch = (path, init) => {
        const headers = { ...init?.headers, "x-page-time": Date.now() };
        return send(path, { ...init, headers });
      };
    });
    await page.route(/\/api\/(snapshot|projects\/)/, (route) => {
      if (route.request().url().includes("/api/snapshot")) polls++;
      // The age is never exact.
      synthetic.refresh = refreshed
        ? {
            age:
              Number(route.request().headers()["x-page-time"]) -
              refreshed +
              (polls % 20),
            running: true,
          }
        : undefined;
      const { pathname } = new URL(route.request().url());
      const { designs: _, ...rest } = synthetic;
      const project = { ...rest, agents: [{ ...sample, ...agent() }] };
      return route.fulfill({
        json: pathname.includes("/tasks/")
          ? { task, prs: [] }
          : pathname === "/api/snapshot"
            ? { ...project, designs: [shown()] }
            : project,
      });
    });
    await page.route(/\/api\/designs/, (route) => {
      const request = route.request();
      if (request.method() === "GET") reads++;
      if (request.method() === "GET")
        return failing
          ? route.fulfill({ status: 502, json: { error: "Git is silent." } })
          : route.fulfill({
              json: {
                design: shown(),
                now,
                file: now && "/work/tree/specs/synthetic-task.md",
                notes: [],
                ...detail,
              },
            });
      const value = request.postDataJSON();
      sent.push(value);
      if (refused)
        return route.fulfill({ status: 409, json: { error: refused } });
      if (value.type === "approve" && value.version !== now?.version)
        return route.fulfill({
          status: 409,
          json: { error: "The design changed since the page showed it." },
        });
      if (value.type === "approve")
        state = { kind: "approved", at: new Date().toISOString() };
      if (value.type === "skip")
        state = { kind: "skipped", at: new Date().toISOString() };
      const assignment = { status: "started", orchestrator };
      return route.fulfill({
        json: value.type === "open" ? { ok: true } : { assignment },
      });
    });
    const panel = dialog.getByRole("region", { name: "Design" });
    const approve = button("Approve and start Cook");
    const open = async (origin = base) => {
      await page.goto("about:blank");
      await page.goto(`${origin}/#projects/${projectId}/tasks/${task.id}`);
      await openLine(dialog, "Design");
    };
    const refresh = () => page.clock.runFor(16_000);
    const text = panel.locator(".design-text");

    // A new version never takes the place of the one that a click is about to approve.
    await open();
    await text.getByText("First version").waitFor();
    now = { text: "Second version", version: versions.second };
    state = { ...state, version: versions.second };
    await refresh();
    await panel.getByText("The file changed.").waitFor();
    await text.getByText("First version").waitFor();
    assert(await approve.isDisabled());
    await views("changed");
    await button("Show the new version").click();
    await text.getByText("Second version").waitFor();
    // A click between two reads approves nothing, and shows the new version.
    now = { text: "Third version", version: "3".repeat(64) };
    await approve.click();
    await panel.getByText("This is the new version.").waitFor();
    await text.getByText("Third version").waitFor();
    assert.equal(sent.at(-1).version, versions.second);
    await approve.click({ trial: true });
    await shot("refused-dark");
    // After an edit in another app, the latest version is there at once.
    now = { text: "Fourth version", version: versions.first };
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await text.getByText("Fourth version").waitFor();
    assert.equal(await panel.getByText("The file changed.").count(), 0);
    // Orca opens the file, and the text has no HTML and no image.
    await button("Open the file in Orca").click();
    await page.getByText("Opened in Orca").waitFor();
    assert.deepEqual(sent.at(-1), { type: "open", id: shown().id });
    await panel.getByRole("button", { name: "Open Sage in Orca" }).waitFor();
    assert.equal(await button("Copy the path").count(), 0);
    now = {
      text: `<b id="html">Bold</b> ![Plan](https://example.com/a.png)\n\n${"word ".repeat(wordLimit)}`,
      version: "5".repeat(64),
    };
    await open();
    await panel.getByText(`${countWords(now.text)} words in`).waitFor();
    assert.equal(await page.locator("#html, .design-text img").count(), 0);
    await text.getByText("[Image: Plan]").waitFor();
    await approve.click({ trial: true });
    await views("long");
    console.log("a click approves only the version on screen");

    // Each refresh reads the design once, however often the page asks if it ended, and
    // nothing reads one that was stopped.
    const readsOf = async (refreshes) => {
      await open();
      await text.first().waitFor({ state: "attached" });
      const before = reads;
      for (let n = 0; n < refreshes; n++) {
        refreshed += 10_000;
        for (let poll = 0; poll < 4; poll++) {
          let answered = false;
          const answer = page
            .waitForResponse(/\/api\/snapshot/)
            .then((response) => response.finished())
            .then(() => (answered = true));
          const asked = polls;
          // The clock stands still for the answer, so its age stays right.
          while (polls === asked && !answered) await page.clock.runFor(100);
          await answer;
        }
      }
      return reads - before;
    };
    now = { text: "First version", version: versions.first };
    refreshed = (await page.evaluate(() => Date.now())) - 10_000;
    const read3 = await readsOf(3);
    assert(read3 >= 2 && read3 <= 4, `${read3} reads in 3 refreshes`);
    const review = state;
    state = { kind: "stopped", at: new Date().toISOString() };
    assert.equal(await readsOf(3), 0);
    state = review;
    refreshed = 0;

    // What the owner must know comes before the button.
    const blocked = "The designer also changed src/app.ts. Undo this first.";
    const note = "Cook changed since you started the design.";
    detail = { blocked, notes: [note] };
    now = { text: "First version", version: versions.first };
    await open();
    await panel.getByText(blocked).waitFor();
    await panel.getByText(note).waitFor();
    assert(await approve.isDisabled());
    await views("blocked");
    detail = {};
    // Ducky can lose the file for a moment.
    failing = true;
    await refresh();
    await panel.getByText("Git is silent.").waitFor();
    await text.getByText("First version").waitFor();
    failing = false;
    await panel.getByRole("button", { name: "Try again" }).click();
    await panel.getByText("Git is silent.").waitFor({ state: "detached" });

    // Paseo has no command for a file, and another device has no path.
    orchestrator = "paseo";
    await open();
    await panel.getByRole("link", { name: "Open Sage in Paseo" }).waitFor();
    await button("Copy the path").waitFor();
    assert.equal(await panel.getByText("in Orca").count(), 0);
    await views("paseo");
    const device = await pairedDevice(page, base);
    await open(device);
    await button("Copy the text").waitFor();
    await panel.getByRole("link", { name: "Open Sage in Paseo" }).waitFor();
    assert.equal(await button("Copy the path").count(), 0);
    orchestrator = "orca";
    await open(device);
    await button("Copy the text").waitFor();
    assert.equal(await panel.getByText(/^Open/).count(), 0);
    await approve.click({ trial: true });

    // Without a file, the builder can still start.
    const reason = "The designer ended without a file.";
    state = { kind: "missing", reason };
    now = undefined;
    await open();
    await panel.getByText(reason).waitFor();
    assert.equal(await approve.count(), 0);
    assert.equal(await button("Copy the text").count(), 0);
    await panel.getByRole("button", { name: "Open Sage in Orca" }).waitFor();
    await button("Stop here").waitFor();
    await views("missing");
    await button("Start Cook without a design").click();
    await panel.getByText("Started without a design").waitFor();
    assert.deepEqual(sent.at(-1), { type: "skip", id: shown().id });

    // A tool that does not answer is no proof that the designer ended.
    state = { kind: "working", unread: true, note: "Ducky cannot check Orca." };
    await open();
    await panel.getByText("Ducky cannot check Orca.").waitFor();
    assert.equal(await approve.count(), 0);
    await views("unread");

    // A change after the approval needs another click, and starts nobody.
    const at = new Date().toISOString();
    const approved = { text: "First version", version: versions.first, at };
    detail = { approved };
    state = { kind: "approved", at, changed: true };
    now = { text: "Later version", version: versions.second };
    await open();
    await panel.getByText("The file changed after you approved it.").waitFor();
    await text.getByText("Later version").waitFor();
    await panel.getByText("Cook is not told about it.").waitFor();
    await views("changed-after");
    detail = { approved, blocked: "The designer is working." };
    await open();
    await panel.getByText("The designer is working.").waitFor();
    assert(await button("Approve this version").isDisabled());
    detail = { approved };
    await open();
    // It is disabled until the page has the text.
    await button("Approve this version").click({ trial: true });
    await button("Approve this version").focus();
    await sends(page, "/api/designs", () => page.keyboard.press("Enter"));
    await button("Approve this version").waitFor({ state: "detached" });
    assert.equal(sent.at(-1).version, versions.second);
    // The copy stays once the worktree is gone.
    now = undefined;
    detail = { approved, file: undefined };
    await open();
    await panel.getByText("Read the approved design").click();
    await text.getByText("First version").waitFor();
    assert.equal(await button("Open the file in Orca").count(), 0);
    await useTheme(page, "light");
    await shot("copy-light");
    // A later design does not hide the approved one, and a failure looks like one.
    detail = { approved: { ...approved, earlier: true } };
    state = {
      kind: "review",
      version: versions.second,
      words: 2,
      failed: true,
    };
    now = { text: "Half a version", version: versions.second };
    await open();
    await panel.getByText("Design failed").waitFor();
    await panel.getByText("Its run failed, so this design may not").waitFor();
    await panel.getByText("Read the design you approved before").click();
    await text.getByText("First version").waitFor();
    await views("failed");
    console.log("a missing or later file never starts a builder by itself");

    // Without a bot for a second opinion, the form offers to create one.
    const askFor = button("Ask for a second opinion");
    detail = {};
    state = { kind: "review", version: versions.first, words: 2 };
    now = { text: "First version", version: versions.first };
    await open();
    await askFor.click();
    await dialog
      .getByText("This needs a Challenger, and this project has none.")
      .waitFor();
    assert(await button("Start agent").isDisabled());
    await views("ask-no-bot");
    await button("Create a bot").click();
    assert.deepEqual(
      await dialog
        .getByRole("combobox", { name: "Kind", exact: true })
        .locator("option")
        .allInnerTexts(),
      ["Challenger"],
    );
    await button("Cancel").click();
    await button("Cancel").click();
    // They share a worktree, so another tool starts nothing.
    const critic = bot("p1", "Critic", { kind: "challenger", picture: "dog" });
    synthetic.bots = [cook, sage, critic];
    synthetic.sources[0].orchestrators = ["paseo", "orca"];
    await open();
    await askFor.click();
    await dialog.getByText("Sage uses Orca and Critic uses Paseo.").waitFor();
    await dialog.getByText("Change the tool in Details.").waitFor();
    assert(await button("Start Critic").isDisabled());
    await views("ask-two-tools");
    await dialog
      .getByRole("combobox", { name: "Orchestrator" })
      .selectOption("orca");
    // The request has the version on screen, and a retry has the same ID.
    refused = "Another agent is working in this worktree.";
    await button("Start Critic").click();
    await noteIn(dialog).getByText(refused).waitFor();
    refused = undefined;
    // The form comes back with the same request.
    await tryAgain(page);
    await button("Start Critic").click();
    await said(page, "Second opinion started");
    const [first, second] = sent.slice(-2);
    assert.deepEqual(first, second);
    assert.equal(first.type, "challenge");
    assert.equal(first.id, shown().id);
    const { request } = first;
    assert.deepEqual(request.design, {
      kind: "challenge",
      version: versions.first,
    });
    assert.equal(request.profile, "challenger");
    assert.equal(request.orchestrator, "orca");
    assert.equal(request.taskId, task.id);
    assert.equal(request.includeRelated, false);
    for (const name of ["worktreeId", "prNumber", "workflow", "comments"])
      assert(!(name in request), name);

    // Another project does not list the task. The design still leads to the form.
    synthetic.tasks = [];
    await page.goto("about:blank");
    await page.goto(`${base}/#open/Design%3A${shown().id}`);
    await openLine(dialog, "Design");
    await askFor.click();
    await dialog.getByRole("heading", { name: task.title }).waitFor();
    await dialog.getByText("Second opinion about its design").waitFor();
    await button("Cancel").click();
    await askFor.waitFor();
    synthetic.tasks = [task];

    // While the teammate works, or may work, nothing can be approved.
    const by = { agentId: "sample1", botId: critic.id, orchestrator };
    const about = { id: crypto.randomUUID(), version: versions.first, by };
    const heardIn = panel.getByRole("region", { name: "Second opinion" });
    opinion = { ...about, state: { kind: "working" } };
    detail = { blocked: "Critic gives a second opinion." };
    await open();
    await heardIn.getByText("You cannot approve the design while").waitFor();
    assert.equal(await approve.count(), 0);
    assert.equal(await askFor.count(), 0);
    await button("Stop Critic").click({ trial: true });
    await button("Open Critic in Orca").click({ trial: true });
    await views("opinion-working");
    const silent = "Ducky cannot check Orca.";
    opinion.state = { kind: "working", unread: true, note: silent };
    await open();
    await panel.getByText(silent).waitFor();
    await heardIn.getByText("Ducky cannot check Critic now.").waitFor();
    assert.equal(await approve.count(), 0);
    // A teammate that failed does not stop the owner.
    detail = {};
    opinion.state = {
      kind: "missing",
      reason: "The run of Critic failed.",
      failed: true,
    };
    await open();
    await heardIn.getByText("The run of Critic failed.").waitFor();
    await approve.click({ trial: true });
    await askFor.click({ trial: true });
    await views("opinion-failed");
    // Without its designer, the opinion can still be copied.
    const heard = {
      text: "1. **It loses data.** Keep the old file.",
      version: "a".repeat(64),
      message: "Read the opinion in `specs/synthetic-task-opinion.md`.",
    };
    const unsendable = "Sage is not in Orca any more.";
    opinion.state = { kind: "ready", failed: true };
    detail = { opinion: { ...heard, unsendable } };
    await open();
    await heardIn.getByText("It loses data.").waitFor();
    await heardIn.getByText("so this opinion may not be complete").waitFor();
    await heardIn.getByText(unsendable).waitFor();
    await button("Copy the opinion").click({ trial: true });
    assert.equal(await button("Send to Sage").count(), 0);
    await approve.click({ trial: true });
    // The teammate failed, so the owner can ask again.
    await askFor.click({ trial: true });
    await views("opinion-unsendable");
    // A refusal is beside the button, and the same opinion keeps its ID.
    opinion.state = { kind: "ready" };
    detail = { opinion: heard };
    await open();
    await button("Send to Sage").click();
    assert.equal(await askFor.count(), 0);
    refused = "Sage is working. Nothing was sent.";
    const send = button("Send");
    await send.click();
    await noteIn(dialog).getByText(refused).waitFor();
    refused = undefined;
    await tryAgain(page);
    await button("Send to Sage").click();
    await send.click();
    await said(page, "Sent to Sage");
    const [tried, again] = sent.slice(-2);
    assert.deepEqual(tried, again);
    assert.deepEqual(tried, {
      ...{ type: "send", id: shown().id, requestId: tried.requestId },
      ...{ version: heard.version, message: heard.message },
    });
    // Another text needs another look before it is sent.
    detail = { opinion: { ...heard, text: "Later", version: "b".repeat(64) } };
    await refresh();
    await heardIn.getByText("Later").waitFor();
    assert.equal(await send.count(), 0);

    // It stays readable after the approval, and says when it was about another version.
    const kept = { text: "Second version", version: versions.second, at };
    state = { kind: "approved", at };
    detail = { opinion: heard, approved: kept };
    synthetic.assignments = [
      {
        ...{ requestId: crypto.randomUUID(), projectId, status: "started" },
        ...{ profile: "architecture-reviewer", provider: "codex" },
        ...{ orchestrator, createdAt: at },
        approved: { design: shown().id, unread: true },
      },
    ];
    await open();
    await heardIn.getByText("earlier version of the design").waitFor();
    await heardIn.getByText("Read the second opinion").click();
    await heardIn.getByText("It loses data.").waitFor();
    assert.equal(await button("Send to Sage").count(), 0);
    // A review that could not read the design did not check it.
    const unread = panel.getByText("so the design was not checked.");
    await unread.waitFor();
    await views("not-checked");
    synthetic.assignments.push({
      ...synthetic.assignments[0],
      ...{ requestId: crypto.randomUUID(), approved: { design: shown().id } },
      createdAt: new Date(Date.parse(at) + 60_000).toISOString(),
    });
    await open();
    await heardIn.waitFor();
    assert.equal(await unread.count(), 0);
    console.log("an opinion never approves, starts or sends by itself");
  },
);
