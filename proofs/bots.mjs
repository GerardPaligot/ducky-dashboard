import assert from "node:assert/strict";
import { codeOf } from "../services/index.ts";
import { withServices } from "../shared/services.ts";
import { architectureMethod } from "../shared/architecture.ts";
import { kinds } from "../shared/schema/kinds.ts";
import { allParts } from "../shared/schema/parts.ts";
import { bot, seePrompts } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { toolList } from "./lib/tools.mjs";

// The demo has a project with a bot of each kind, and one without.
await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, field, tabs, shot } = demo;
  const { narrow, wide, fits, model, reasoning } = demo;
  const { mate, pickBot, adjust, readPrompt } = demo;
  const { newAgent, openLine, openMore } = demo;
  const setup = dialog.locator(".launch-details > summary");
  const name = dialog.getByLabel("Name");
  const rows = map.locator(".row.bot");
  const says = (text) => dialog.getByText(text, { exact: true }).waitFor();
  const views = areaViewsOf(demo);
  const project = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id);
    await tabs.getByText("Team").click();
  };

  await project("browser");
  assert.deepEqual(await rows.locator("b").allInnerTexts(), [
    "Architect",
    "Assistant",
    "Challenger",
    "Chief of Staff",
    "Designer",
    "Documenter",
    "Guardian",
    "Implementer",
    "Optimizer",
    "Release planner",
    "Reviewer",
    "Second opinion",
    "Simplifier",
    "Tester",
  ]);
  await map.getByText(/without memory of the others/).waitFor();
  const implementer = rows.filter({ hasText: "Implementer" }).first();
  await implementer
    .getByText("Paseo · Codex · Codex · Codex demo · high")
    .waitFor();
  await views("list", map, rows);

  // The keyboard creates a bot. Its look follows its kind until the owner changes it.
  await button("New bot").focus();
  await page.keyboard.press("Enter");
  await says("New bot");
  assert.equal(await name.inputValue(), "Executor");
  await field("Kind").selectOption("reviewer");
  assert.equal(await name.inputValue(), "Bug Hunter");
  const posting = dialog.getByLabel("Post the review on GitHub");
  // Nothing of a new bot goes out before the owner says so.
  assert.equal(await posting.isChecked(), false);
  await posting.check();
  await dialog.getByText("sample-owner will post the comments").waitFor();
  await field("Kind").selectOption("challenger");
  assert.equal(await posting.count(), 0);
  await name.fill("  implementer ");
  await dialog.getByText("Another bot of this project is called").waitFor();
  assert(await button("Create bot").isDisabled());
  await views("form", dialog);
  await name.fill("Nightly helper");
  await dialog.getByRole("radio", { name: "bird" }).focus();
  await page.keyboard.press("ArrowRight");
  assert(await dialog.getByRole("radio", { name: "bot" }).isChecked());
  await dialog.getByLabel(/^Instructions of this bot/).fill("Check the docs.");
  await button("Create bot").focus();
  await page.keyboard.press("Enter");
  await rows.getByText("Nightly helper").waitFor();

  // Its panel lists its agents, and a new name is on them at once.
  await rows.filter({ hasText: "Implementer" }).first().click();
  await dialog.getByText("Add shortcuts to the… · Implementer").waitFor();
  await says("Keep each change small.");
  await views("panel", dialog);
  await button("Change").click();
  await dialog
    .getByText(/It changes no running agent and no planned/)
    .waitFor();
  await name.fill("Builder");
  await button("Save bot").click();
  const agents = map.locator(".row.agent");
  const started = agents.filter({ hasText: /codex.*· Implementer/s });
  await started.getByText("Builder", { exact: true }).waitFor();
  await views("agents", map, agents);
  await started.click();
  await says("Builder · Write the code");
  await shot("agent-panel-dark");
  await page.keyboard.press("Escape");

  // Deleting says who still uses it. The older agents keep its name.
  await rows.filter({ hasText: "Builder" }).click();
  await button("Delete").click();
  await dialog.getByText("1 planned agent uses it and keeps its").waitFor();
  await narrow();
  assert(await fits(dialog));
  await shot("delete-phone");
  await wide();
  await button("Keep").click();
  assert.equal(await button("Delete bot").count(), 0);
  await button("Delete").click();
  await button("Delete bot").click();
  await rows.getByText("Builder").waitFor({ state: "detached" });
  await agents.getByText("Builder", { exact: true }).waitFor();
  // The plan still has what it was approved with.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await map
    .locator(".row")
    .filter({ hasText: "When the agent “Add shortcuts to the… · Implementer”" })
    .click();
  await button("Change").click();
  const planned = dialog.getByRole("radio", { name: /^Builder .*As planned$/ });
  assert(await planned.isChecked());
  assert.match(await readPrompt(), /Keep each change small\./);
  await button("Plan Builder").click({ trial: true });
  await shot("planned-dark");

  // One click creates the three suggested bots, with what the project had saved.
  await project("notes");
  await map.getByText("This project has no bots yet.").waitFor();
  await map
    .getByText(/Codex · Codex demo · low/)
    .nth(1)
    .waitFor();
  // They post nothing until the owner says so.
  await map
    .getByText("It posts no comment. You can change that in its settings.")
    .nth(1)
    .waitFor();
  // Each card says the kind beside the name.
  assert.deepEqual(await map.locator("fieldset .beside-name").allInnerTexts(), [
    ...[" · Implementer", " · Reviewer", " · Architect"],
  ]);
  await views("suggested", map);
  // On a large screen too, the Architect is under the Reviewer.
  await page.setViewportSize({ width: 1920, height: 1000 });
  const [reviewer, architect] = await Promise.all(
    ["Bug Hunter", "Formalizer"].map((name) =>
      map.getByRole("group", { name, exact: true }).boundingBox(),
    ),
  );
  assert.equal(architect.x, reviewer.x);
  assert(architect.y > reviewer.y);
  await shot("suggested-large");
  await wide();
  await button("Create all three").click();
  await rows.nth(2).waitFor();
  assert.deepEqual(await rows.locator("b").allInnerTexts(), [
    "Bug Hunter",
    "Executor",
    "Formalizer",
  ]);
  // The method is in the kind, so its bot needs no instructions. The form says in one
  // sentence what each use is.
  await button("New bot").click();
  for (const [kind, picture, posts, sentences] of [
    [
      "Optimizer",
      "panda",
      true,
      [
        "Reproduce a slowdown, measure it and keep only the changes with a proven gain.",
        "Report only the slowdowns that the pull request adds, each with its number, without editing code.",
      ],
    ],
    [
      "Simplifier",
      "worm",
      true,
      [
        "Simplify existing code, and keep only the removals that are proven safe.",
        "Find the code to remove from the pull request, without changing the pull request itself.",
      ],
    ],
    [
      "Architect",
      "turtle",
      true,
      [
        "Review the architecture, simplicity, and documentation, without editing code.",
      ],
    ],
    [
      "Guardian",
      "shell",
      true,
      [
        "Prove the security problem of the task, make the smallest correction and look for the same problem elsewhere.",
        "Look for security problems in the code that exists, without editing code.",
        "Report the security problems that the pull request adds. Do not edit code.",
      ],
    ],
    [
      "Designer",
      "snail",
      true,
      [
        "Report where the changed screens differ from the rest of the app, without editing code.",
      ],
    ],
    [
      "Challenger",
      "dog",
      false,
      ["Challenge the assumptions and identify risks. Do not edit code."],
    ],
  ]) {
    await field("Kind").selectOption({ label: kind });
    // Ducky suggested an Architect, so its name and its picture are taken.
    const taken = kind === "Architect";
    const { firstName } = kinds.find((k) => k.name === kind);
    assert.equal(await name.inputValue(), taken ? "Formalizer 2" : firstName);
    assert.equal(
      await dialog.getByRole("radio", { name: picture }).isChecked(),
      !taken,
    );
    for (const text of sentences) await says(text);
    assert.equal(await posting.count(), posts ? 1 : 0);
    await views(kind.toLowerCase() + "-form", dialog);
  }
  await button("Cancel").click();
  // The bot that tests must know how to start the app and take screenshots.
  await button("New bot").click();
  const hint = dialog.getByText(
    "If the project does not explain how to start the app with test data and how to take a screenshot of it, write it here.",
  );
  assert.equal(await hint.count(), 0);
  await field("Kind").selectOption({ label: "Tester" });
  assert.equal(await name.inputValue(), "Breaker");
  assert(await dialog.getByRole("radio", { name: "rat" }).isChecked());
  await says(
    "Use the product, try each success criterion and report what fails, without editing code.",
  );
  assert.equal(await posting.isChecked(), false);
  await hint.waitFor();
  await later(page.locator(".toast"), { state: "hidden" });
  await views("test-form", dialog);
  await button("Create bot").click();
  await rows.getByText("Breaker").waitFor();
  // A task without a pull request leaves one bot, so it is chosen.
  await tabs.getByText("Tasks").click();
  await map.getByText("Paste text without its style").click();
  await openMore();
  await newAgent.click();
  await mate("Executor").waitFor();
  assert(await mate("Executor").isChecked());
  assert.equal(await mate("Breaker").count(), 0);
  await setup.getByText(/^Paseo · Codex/).waitFor();
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await tabs.getByText("Team").click();
  // Another project can have a bot of the same name, and the kind has its own setup.
  await button("New bot").click();
  await field("Kind").selectOption("documenter");
  await dialog.getByLabel("Account").waitFor();
  assert.equal(await field("Provider").inputValue(), "claude");
  assert.equal(await field("Account").inputValue(), "claude-personal");
  assert.equal(await model.inputValue(), "demo-claude");
  assert.equal(await reasoning.inputValue(), "high");
  await button("Cancel").click();

  // The pull request of a project with a bot for its architecture has a button, and the
  // method comes before the words of the bot.
  await page.goto("about:blank");
  await page.goto(
    base + "/?demo#projects/recipes/tasks/example%2Frecipes%2333",
  );
  await openMore();
  await button("Review architecture").click();
  await pickBot("Inspector");
  await dialog
    .getByText("Reviews are posted as sample-owner, and everyone can")
    .waitFor();
  await views("architecture-launch", dialog);
  const review = await readPrompt();
  assert(review.includes(architectureMethod(codeOf(), allParts)));
  assert(review.endsWith("\nThe rules of the kitchen are in `docs/rules.md`."));
  await seePrompts(dialog);
  assert.deepEqual(
    await dialog.getByRole("tabpanel").locator("mark").allInnerTexts(),
    ["<how to read the approved design>"],
  );
  await dialog
    .getByText("marked in the prompts: how to read the approved design.")
    .waitFor();
  await views("architecture-prompt", dialog);
  await button("Back").click();
  await button("Start Inspector").click();
  await openLine("Agents");
  await dialog.locator(".session", { hasText: "#33 · Inspector" }).waitFor();

  // A card has the bot and its kind, and one line its setup. A change is for this
  // start only.
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/browser/tasks/1000");
  await openMore();
  await button("Review PR").first().waitFor();
  await newAgent.click();
  await pickBot("Implementer");
  await dialog.getByLabel(/^Something Implementer should know/).fill("Mine");
  await setup
    .getByText("Paseo · Codex · Codex demo · Starts now", { exact: true })
    .waitFor();
  assert.match(await readPrompt(), /Keep each change small\.\s+Mine/);
  await views("launch", dialog);
  await adjust();
  await says("These changes are for this time only.");
  assert.equal(await reasoning.inputValue(), "high");
  await reasoning.selectOption("low");
  await setup.getByText("low (changed)").waitFor();
  await views("launch-changed", dialog);
  await button("Start Implementer").click();
  await button("Start Implementer").waitFor({ state: "detached" });
  await openLine("Agents");
  await dialog
    .locator(".session", { hasText: "Fix native input focus… · Implementer" })
    .waitFor();
  await shot("task-dark");
  await page.keyboard.press("Escape");
  await tabs.getByText("Team").click();
  await implementer.getByText("Codex demo · high").waitFor();

  // A task that belongs to a project is run by its bots.
  await demo.openTask("Fix native input focus");
  await openMore();
  await newAgent.click();
  await pickBot("Second opinion");
  assert.match(await readPrompt(), /Start with the simplest design/);
  await shot("outside-project-dark");
  await button("Start Second opinion").click();
  await dialog.waitFor({ state: "detached" });
  await map.getByText("Second opinion").first().waitFor();
});

// Outside the demo: what a bot uses can be lost, and the page can be old.
await prove(async (tools) => {
  const { page, base, map, dialog, button, field, tabs, shot } = tools;
  const { narrow, wide, fits, model, reasoning } = tools;
  const { mate, pickBot, adjust, readPrompt, newAgent, openMore } = tools;
  const setup = dialog.locator(".launch-details > summary");
  const notes = dialog.getByLabel(/should know\?/);
  const root = "/work/app";
  const id = "11111111-1111-4111-8111-111111111111";
  const work = { id: "work", name: "Work", usable: true };
  const personal = { id: "personal", name: "Personal", usable: true };
  const opus = { id: "opus", model: "Opus", thinkingOptionIds: ["high"] };
  const settings = {
    account: "personal",
    provider: "claude",
    model: "opus",
    reasoning: "high",
  };
  const coder = bot(root, "Coder", {
    settings,
    instructions: "Own words.",
  });
  const usual = () => ({
    bots: [coder],
    accounts: [work, personal],
    models: [opus],
    orchestrators: ["paseo", "orca"],
    posts: [],
    prs: [],
    snapshots: 0,
  });
  let server = usual();
  const task = {
    id: "42",
    title: "Sample task",
    url: "",
    projects: [{ id: "7", name: "Backlog" }],
  };
  const overview = () => ({
    agents: [],
    prs: server.prs,
    tasks: [task],
    errors: {},
    bots: server.bots,
    projects: [
      withServices({
        id,
        name: "Backlog",
        repository: "example/app",
        sourceId: root,
        workspaceId: root,
        workspaceName: "Base",
        tasks: { tracker: "asana", kind: "project", id: "7" },
      }),
    ],
    sources: [
      {
        id: root,
        orchestrators: server.orchestrators,
        name: "App",
        repository: "example/app",
        workspaceCount: 1,
        workspaces: [{ id: root, name: "Base" }],
      },
    ],
  });
  const answer = (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      server.posts.push([pathname, body]);
      if (server.refused)
        return route.fulfill({ status: 409, json: { error: server.refused } });
      if (pathname !== "/api/page/change-bots")
        return route.fulfill({
          json: {
            id: "new",
            assignment: {
              ...body,
              status: "started",
              createdAt: "2026-01-01T00:00:00Z",
            },
          },
        });
      server.bots = [...server.bots, ...body.bots];
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === "/api/page/tools")
      return route.fulfill({ json: toolList });
    if (pathname === "/api/page/models")
      return route.fulfill({ json: server.models });
    if (pathname === "/api/page/accounts")
      return route.fulfill({
        json: { accounts: server.accounts, sourceId: root, preferred: "work" },
      });
    if (pathname === "/api/page/commenter")
      return route.fulfill({
        json: { account: "sample-owner", audience: "private" },
      });
    if (pathname === "/api/page/task")
      return route.fulfill({ json: { task, prs: server.prs } });
    if (pathname === "/api/page/overview") server.snapshots++;
    return route.fulfill({ json: overview() });
  };
  await page.route("**/api/**", answer);
  const says = (text) => dialog.getByText(text, { exact: true }).waitFor();
  const go = async (address, state) => {
    server = { ...usual(), ...state };
    await page.goto("about:blank");
    await page.goto(base + "/" + address);
  };
  // The only bot that can do it is chosen.
  const open = async (state) => {
    await go("#projects/" + id + "/tasks/42", state);
    await openMore();
    await newAgent.click();
    await setup.waitFor();
  };
  const refreshed = async () => {
    const before = server.snapshots;
    await page.clock.runFor(31000);
    for (let n = 0; server.snapshots === before; n++) {
      assert(n < 100, "The page did not refresh");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  // Its name also has the one of the bot.
  const launch = dialog.getByRole("button", { name: /^Start / });

  // The launch has the bot and its choices, and not the default account.
  await open();
  await adjust();
  await field("Account").waitFor();
  assert.equal(await field("Account").inputValue(), "personal");
  await button("Start Coder").click();
  await page.locator(".toast").getByText("Agent launched").waitFor();
  const [path, sent] = server.posts[0];
  assert.equal(path, "/api/page/launch");
  assert.deepEqual(sent.bot, { id: coder.id, instructions: "Own words." });
  for (const [name, value] of Object.entries(settings))
    assert.equal(sent[name], value, name);

  // A refresh changes no field. A bot that changed elsewhere must be read again.
  await open();
  await adjust();
  await reasoning.selectOption("");
  await notes.fill("Mine");
  server.bots = [{ ...coder, name: "Coder of today" }];
  await refreshed();
  assert.equal(await reasoning.inputValue(), "");
  await mate("Coder of today").waitFor();
  await button("Start Coder of today").waitFor();
  assert.equal(await reasoning.inputValue(), "");
  await launch.click({ trial: true });
  server.bots = [{ ...coder, instructions: "Other words." }];
  await refreshed();
  await dialog.getByText("This bot changed.").waitFor();
  assert(await launch.isDisabled());
  assert.match(await readPrompt(), /Own words/);
  await shot("changed-dark");
  await button("Use it as it is now").click();
  assert.match(await readPrompt(), /Other words\.\s+Mine/);
  await launch.click({ trial: true });
  server.bots = [{ ...coder, deleted: true, instructions: "" }];
  await refreshed();
  await dialog.getByText("This bot was deleted.").waitFor();
  assert(await launch.isDisabled());

  // Each lost choice is named in the form, where Details opens by itself, and nothing
  // takes its place.
  const lost = [
    [
      "account-removed",
      { accounts: [work] },
      "The selected account was removed in Paseo. Choose another account.",
      () => field("Account").selectOption("work"),
    ],
    [
      "account-signed-out",
      { accounts: [work, { ...personal, usable: false }] },
      "The selected account, Personal, was signed out in Paseo. Choose another account.",
      () => field("Account").selectOption("work"),
    ],
    [
      "model",
      { models: [{ ...opus, id: "sonnet", model: "Sonnet" }] },
      "The model opus is not available any more. Choose another one.",
      () => model.selectOption("sonnet"),
    ],
    [
      "reasoning",
      { models: [{ ...opus, thinkingOptionIds: [] }] },
      "The reasoning level high is not available for Opus any more. Choose another one.",
      () => reasoning.selectOption(""),
    ],
    [
      "tool",
      {
        orchestrators: ["paseo"],
        bots: [
          { ...coder, settings: { ...coder.settings, orchestrator: "orca" } },
        ],
      },
      /^Orca is not available for this project/,
      () => field("Orchestrator").selectOption("paseo"),
    ],
  ];
  for (const [name, state, text, fix] of lost) {
    await open(state);
    await dialog.getByText(text).first().waitFor();
    assert(await launch.isDisabled(), name);
    await narrow();
    assert(await fits(dialog), name);
    await shot("lost-" + name + "-phone");
    await wide();
    await fix();
    if (name === "tool") await field("Account").selectOption("personal");
    await launch.click({ trial: true });
    // The list of bots says it too.
    await go("#projects/" + id, state);
    await tabs.getByText("Team").click();
    await map.getByText(text).waitFor();
  }
  await shot("lost-list-dark");

  // Too long: the form says by how much, and starts nothing. The instructions and the notes
  // fit together, so it takes the format of a design too.
  const long = "a".repeat(4096);
  const drafter = bot(root, "Drafter", {
    ...{ kind: "architect", settings, instructions: long, format: long },
  });
  await open({ bots: [coder, drafter] });
  await dialog.getByLabel("Start with a design").check();
  await dialog.getByLabel(/^Which direction/).fill(long);
  const tooLong = dialog.getByText(
    /^The prompt “Design” is \d+ characters too long/,
  );
  const [excess] = (await tooLong.innerText()).match(/\d+/);
  assert(await launch.isDisabled());
  await shot("too-long-dark");
  await button("See it").click();
  await dialog.getByText(excess + " too many").waitFor();
  await button("Back").click();

  // Without a bot, the form creates one and keeps what was written.
  await open({ bots: [] });
  await notes.fill("Mine");
  await button("Create a bot").click();
  await dialog.getByLabel("Name").fill("Coder");
  server.refused = "Enable this project first.";
  await field("Provider").selectOption("claude");
  await button("Create bot").click();
  await says(server.refused);
  server.refused = undefined;
  await button("Create bot").click();
  await setup.getByText(/^Paseo · Claude/).waitFor();
  assert(await mate("Coder").isChecked());
  assert.equal(await notes.inputValue(), "Mine");
  await launch.click({ trial: true });

  // A bot that needs a pull request is not chosen for a task without one, and no
  // new one can be of such a kind.
  const checker = bot(root, "Checker", { kind: "reviewer" });
  await open({ bots: [checker] });
  await button("Create a bot").waitFor();
  assert.equal(await mate("Checker").count(), 0);
  await button("Create a bot").click();
  const kinds = await field("Kind").innerText();
  assert.match(kinds, /Implementer/);
  assert.doesNotMatch(kinds, /Reviewer|Tester|Assistant|Chief/);
  await button("Create bot").click();
  await setup.getByText(/^Paseo · Codex/).waitFor();
  assert(await mate("Executor").isChecked());
  // Another device has it too.
  const other = await page.context().browser().newPage();
  await other.route("**/api/**", answer);
  await other.goto(base + "/#projects/" + id);
  await other.locator(".project-tabs").getByText("Team").click();
  await other.locator(".row.bot").getByText("Executor").waitFor();
  await other.close();

  // A test and a review of the interface run the code of the pull request, so a fork has
  // no button and no start.
  const pull = (isCrossRepository) => ({
    ...{ number: 7, title: "Sample change", branch: "topic", taskId: "42" },
    ...{ url: "https://github.com/example/app/pull/7", review: "pending" },
    ...{ baseRefName: "main", headRefOid: "a".repeat(40), isCrossRepository },
  });
  const team = [
    bot(root, "Tester", { kind: "tester", picture: "rat", settings }),
    bot(root, "Designer", { kind: "designer", picture: "snail", settings }),
    bot(root, "Reviewer", { kind: "reviewer", settings }),
  ];
  const refusal = dialog.getByText(
    "This bot runs the code of the pull request, so it cannot start for a fork.",
  );
  await go("#projects/" + id + "/tasks/42", { bots: team, prs: [pull(true)] });
  await openMore();
  await button("Review PR").waitFor();
  assert.equal(await button("Test PR").count(), 0);
  assert.equal(await button("Review interface").count(), 0);
  await button("Review PR").click();
  assert(await mate("Reviewer").isChecked());
  await launch.click({ trial: true });
  assert.equal(await refusal.count(), 0);
  await go("#projects/" + id + "/tasks/42", { bots: team, prs: [pull(false)] });
  await openMore();
  await button("Review interface").waitFor();
  await button("Test PR").click();
  assert(await mate("Tester").isChecked());
  await launch.click({ trial: true });
  // The form was open already when Ducky learned that it is a fork.
  server.prs = [pull(true)];
  await page.clock.runFor(61000);
  await refusal.waitFor();
  assert.equal(await dialog.getByRole("alert").count(), 1);
  assert(await launch.isDisabled());
  await narrow();
  assert(await fits(dialog));
  await refusal.scrollIntoViewIfNeeded();
  await shot("test-fork-phone");
  await wide();
  await go("#projects/" + id + "/tasks/42", { bots: team, prs: [pull(false)] });
  await openMore();
  await button("Test PR").click();
  await launch.click();
  await page.locator(".toast").getByText("Agent launched").waitFor();
  assert.equal(server.posts[0][1].profile, "tester");
  assert.equal(server.posts[0][1].prNumber, 7);

  // A run outside the project uses the bots of the project of its task.
  await go("#open/Task%3A42");
  await openMore();
  await newAgent.click();
  await pickBot("Coder");
  await adjust();
  await field("Account").waitFor();
  assert.equal(await field("Account").inputValue(), "personal");
  await button("Start Coder").click();
  await page.locator(".toast").getByText("Run started").waitFor();
  assert.equal(server.posts[0][1].account, "personal");
  assert.equal(server.posts[0][1].bot.id, coder.id);
});

// A bot whose account another computer does not have.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, shot, narrow, wide } = demo;
  await page.goto(base + "/?demo#projects/lighthouse/team");
  const row = map.locator(".row.bot").filter({ hasText: "Keeper" });
  await row.click();
  await button("Change").click();
  await dialog.getByText("Studio: the same account").waitFor();
  await dialog.getByText("Old laptop: does not answer").waitFor();
  await dialog.getByLabel("Provider").selectOption("codex");
  const problem =
    "Paseo does not say whose the Codex account of Keeper is, so Ducky cannot find it on Studio.";
  const mine = "Account of this Mac · Codex";
  await dialog.getByText("Studio: " + problem).waitFor();
  await dialog.getByText(mine).waitFor();
  // A problem does not look like the lines without one.
  const colorOf = (text) =>
    dialog
      .locator("small")
      .filter({ hasText: text })
      .evaluate((it) => getComputedStyle(it).color);
  assert.notEqual(await colorOf(problem), await colorOf("Old laptop:"));
  // The account of a bot is always one of this Mac.
  assert.equal(await dialog.getByText("Codex (Studio)").count(), 0);
  await dialog.getByText(mine).scrollIntoViewIfNeeded();
  await shot("missing-there");
  await narrow();
  assert(await demo.fits(dialog));
  await dialog.getByText(mine).scrollIntoViewIfNeeded();
  await shot("missing-there-phone");
  await wide();
  await button("Save bot").click();
  await dialog.waitFor({ state: "hidden" });
  await row.getByText(problem).waitFor();
  await row.getByText(mine).waitFor();
  await areaViewsOf(demo)("missing-state", row);
});
