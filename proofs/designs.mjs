import assert from "node:assert/strict";
import { countWords, defaultFormat, wordLimit } from "../shared/designs.ts";
import { launchBranch } from "../shared/launch.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { useTheme, viewsOf } from "./lib/views.mjs";

const start = "Start with a design";
const planLater = "A start with a design cannot be planned for later.";

// The form, and the design of a task until its builder works.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, pickBot, mate, map, nav, tabs } = demo;
  const { adjust, readPrompt, field, shot } = demo;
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
    await button("New agent").click();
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

  // It is off each time, and the designer is not one of those who take the task.
  await recipe(31);
  await button("New agent").click();
  assert.equal(await mate("Sage").count(), 0);
  assert.equal(await toggle.count(), 0);
  await pickBot("Cook");
  assert.equal(await toggle.isChecked(), false);
  await views("off");
  // The two texts never mix.
  await known.fill("Use whole numbers.");
  await toggle.check();
  assert.deepEqual(await people(), [
    "Sage writes the design",
    "You edit and approve",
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

  // Details has the setup of both, and no start for later.
  await adjust();
  await dialog.getByText(planLater).waitFor();
  assert.equal(await dialog.getByLabel("Start later").count(), 0);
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
      "Ducky adds only what is marked in the prompts: the name of the file of the design, the number of the pull request, its commit and the findings.",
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
  await button("New agent").click();
  await mate("Cook").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  assert(await focused(toggle));
  await page.keyboard.press("Space");
  await line.waitFor();
  assert(await focused(toggle));
  await button("Start Sage").click({ trial: true });
  await button("Start Sage").focus();
  await page.keyboard.press("Enter");
  await panel.getByText("Writing the design", { exact: true }).waitFor();
  assert.equal(await dialog.locator(".session").count(), 1);
  await panel.getByText("You can approve the design once Sage").waitFor();
  assert.equal(await button("Approve and start Cook").count(), 0);
  await panel.getByRole("button", { name: "Stop here" }).waitFor();
  await later(panel.getByText("Design to review", { exact: true }));
  await panel.getByText("specs/scale-a-recipe-for-more-people.md").waitFor();
  await panel.getByText("Cook gets exactly this version.").waitFor();
  await button("Approve and start Cook").dblclick();
  await panel.getByText(/^Design approved/).waitFor();
  await dialog
    .getByRole("region", { name: "Workflow" })
    .getByText("Writing the code")
    .waitFor();
  assert.equal(await dialog.locator(".session").count(), 2);
  // The form is as before for the next start.
  await button("New agent").click();
  await pickBot("Cook");
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await known.inputValue(), "");
  console.log("one designer starts, then one builder, only after a click");

  // The task that waits is there once, and leads to its design.
  await visit("projects/recipes");
  const waiting = map
    .locator(".attention")
    .filter({ hasText: "Plan the meals of a week" });
  await waiting.getByText("Design to review").waitFor();
  assert.equal(await waiting.count(), 1);
  assert.equal(
    await map
      .locator(".attention")
      .filter({ hasText: /what is left|from a photo/ })
      .count(),
    0,
  );
  await waiting.click();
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
  await panel.getByText("Writing the design", { exact: true }).waitFor();
  await views("working");
  await recipe(40);
  await panel.getByText(/^Design approved/).waitFor();
  await panel.getByText("Read the approved design").click();
  await panel.getByText("One photo of the page must be enough.").waitFor();
  await views("approved");
  // Its panel is the same where its project is not on screen.
  await visit("overview");
  await demo.openTask("Import a recipe from a photo");
  await panel.getByText(/^Design approved/).waitFor();
  console.log(
    "the design is on its task while it works, waits and is approved",
  );

  // A project without a designer creates one, and the form keeps the rest.
  const task = "Update tracker blocking rules";
  await visit("projects/browser");
  await form(task);
  await pickBot("Implementer");
  await known.fill("Keep the old rules.");
  await toggle.check();
  await dialog
    .getByText("No bot of this project has the job “Design a task”.")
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
  assert.deepEqual(await field("Job").locator("option").allInnerTexts(), [
    "Design a task",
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
  assert.equal((await people())[0], "Designer writes the design");
  assert.equal(await direction.inputValue(), "Read the rules from one file.");
  assert.match(await readPrompt("Design"), /Write one page\./);
  // This project has no workflow, and the design does not need one.
  await button("See the full prompts").click();
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), [
    "Design",
    "Build",
  ]);
  await dialog
    .getByText("marked in the prompts: the name of the file of the design.")
    .waitFor();
  await button("Back").click();
  const text = await direction.inputValue();
  await direction.fill("Read one file. ".repeat(270));
  await dialog.getByText(/The prompt “Design” is \d+ characters/).waitFor();
  await dialog
    .getByText("Shorten the direction, the format of the design or the")
    .waitFor();
  assert(await button("Start Designer").isDisabled());
  await views("too-long");
  await direction.fill(text);
  await button("Start Designer").click({ trial: true });

  // Both work in one worktree, so another tool for one of them starts nothing.
  await adjust();
  const setup = dialog.getByRole("group", { name: "Designer writes the" });
  await setup.getByLabel("Orchestrator").selectOption("orca");
  await dialog
    .getByText("Designer uses Orca and Implementer uses Paseo.")
    .waitFor();
  await dialog.getByText("They need the same tool.").waitFor();
  assert(await button("Start Designer").isDisabled());
  await views("two-tools");
  await setup.getByLabel("Orchestrator").selectOption("paseo");
  await button("Start Designer").click({ trial: true });
  await toggle.uncheck();
  assert.equal(await known.inputValue(), "Keep the old rules.");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  console.log("a missing designer is created without losing the form");

  // Its form says when the format is too long, and brings the default one back.
  await tabs.getByText("Bots").click();
  await map.getByRole("button", { name: /^Designer/ }).click();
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
  await map.getByRole("button", { name: /^Designer/ }).click();
  await dialog.getByText("The default format.").waitFor();
  await page.keyboard.press("Escape");
  // Another job has no format.
  await button("New bot").click();
  assert.equal(await format.count(), 0);
  await field("Job").selectOption({ label: "Design a task" });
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
    const sage = bot("p1", "Sage", { job: "architect", picture: "turtle" });
    const cook = bot("p1", "Cook");
    const requestId = crypto.randomUUID();
    const task = { id: "123", title: "Synthetic task", url: "" };
    const versions = { first: "1".repeat(64), second: "2".repeat(64) };
    let orchestrator = "orca";
    let state = { kind: "review", version: versions.first, words: 2 };
    let detail = {};
    let now = { text: "First version", version: versions.first };
    let failing = false;
    const sent = [];
    let reads = 0;
    // When the server last read everything, on the clock of the page.
    let refreshed = 0;
    let polls = 0;
    const shown = () => ({
      id: "33333333-3333-4333-8333-333333333333",
      ...{ projectId, taskId: task.id, title: task.title, state },
      path: "specs/synthetic-task.md",
      createdAt: new Date().toISOString(),
      designer: { agentId: "sample1", botId: sage.id, orchestrator },
      builder: { requestId, botId: cook.id },
    });
    const agent = () => ({
      ...synthetic.agents[0],
      ...{ orchestrator, status: "done", canOpen: orchestrator === "orca" },
      url: orchestrator === "paseo" ? synthetic.agents[0].url : undefined,
      branch: launchBranch(requestId),
    });
    const [sample] = synthetic.agents;
    synthetic.tasks = [task];
    synthetic.errors = {};
    synthetic.bots = [cook, sage];
    synthetic.projects = [
      {
        id: projectId,
        name: "Example project",
        repository: "example/android",
        workspaceName: "Example",
        workspaceId: "demo",
        sourceId: "p1",
        tasks: { tracker: "asana", kind: "project", id: "345" },
      },
    ];
    await page.route(/\/api\/(snapshot|projects\/)/, async (route) => {
      if (route.request().url().includes("/api/snapshot")) polls++;
      // The age is never exact.
      synthetic.refresh = refreshed
        ? {
            age:
              (await page.evaluate(() => Date.now())) -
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
      await panel.waitFor();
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
    await panel.getByText(`${countWords(now.text)} words.`).waitFor();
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
    await button("Approve this version").focus();
    await page.keyboard.press("Enter");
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
    await panel.getByText("Designer failed").waitFor();
    await panel.getByText("Its run failed, so this design may not").waitFor();
    await panel.getByText("Read the design you approved before").click();
    await text.getByText("First version").waitFor();
    await views("failed");
    console.log("a missing or later file never starts a builder by itself");
  },
);
