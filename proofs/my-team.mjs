import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { teamId } from "../shared/schema/team.ts";
import { copyOf, copyProblem, isCopied, withCopy } from "../shared/team.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf, useTheme, viewsOf } from "./lib/views.mjs";

const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);

const sentence = "Changing My team does not change your projects.";
const starts =
  "After you start a bot, the workflow opens the pull request, starts 2 reviews, asks for the fix of the findings, and starts a final check by itself. You merge.";

// The parts of the three forms that copy.
const parts = ({ page, dialog }) => {
  const line = (name) => dialog.getByRole("listitem", { name, exact: true });
  return {
    line,
    copied: (name) => line(name).getByRole("checkbox"),
    says: (text) => dialog.getByText(text).first().waitFor(),
    never: (text) =>
      dialog.getByText(text).first().waitFor({ state: "hidden" }),
    group: dialog.getByRole("group", { name: "Bots", exact: true }),
    toast: page.locator(".toast"),
  };
};

// A thumb can reach each button and each checkbox.
async function touchable(dialog) {
  const targets = dialog.locator(".copied-bot, .copy-actions button");
  for (const target of await targets.all())
    if (await target.isVisible())
      assert((await target.boundingBox()).height >= 42);
}

// The page, with the team of the demo.
const filled = proveDemo(async (demo) => {
  const { page, map, dialog, button, field, shot, fits, narrow, wide } = demo;
  const views = areaViewsOf(demo);
  await button("My team").click();
  assert.equal(new URL(page.url()).hash, "#my-team");
  await map.getByText(sentence).waitFor();
  const rows = map.locator(".row.bot");
  assert.deepEqual(await rows.locator("b").allInnerTexts(), [
    ...["Builder", "Reader", "Keeper", "Judge", "Sage", "Helper"],
  ]);
  await views("page", map, map.getByText(sentence));

  // What belongs to a project is not there.
  for (const text of [
    ...["Who merges?", "Agents at the same time", "Use as my team"],
    ...["Add my team", "Ducky suggests these two", /this project/i],
  ])
    assert.equal(await map.getByText(text).count(), 0, text);
  await map.getByText("You merge in each new project").waitFor();
  await map.getByText("When this is off, it is also off in each").waitFor();

  // A bot has the same form, without what needs a repository.
  await rows.filter({ hasText: "Reader" }).click();
  await dialog.getByText("Say what breaks first").waitFor();
  assert.equal(await dialog.getByText(/will post|^Agents/).count(), 0);
  await button("Delete").click();
  await dialog.getByText("Your projects keep their copies.").waitFor();
  await shot("bot-panel");
  await button("Keep").click();
  await button("Change").click();
  assert(await dialog.getByLabel("Post the review on GitHub").isChecked());
  await field("Kind").selectOption("chief");
  await dialog.getByText("Say what matters most in a project.").waitFor();
  await field("Kind").selectOption("reviewer");
  await field("Orchestrator").selectOption("orca");
  await field("Account").selectOption("demo-personal");
  assert.equal(
    await dialog
      .getByText(/this project|project default|will post|merged pull/i)
      .count(),
    0,
  );
  await dialog.getByLabel("Name").fill("Builder");
  await dialog.getByText("Another bot of My team is called").waitFor();
  assert(await button("Save bot").isDisabled());
  await shot("bot-form");
  await dialog.getByLabel("Name").fill("First reader");
  await button("Save bot").click();
  await rows.getByText("First reader").waitFor();

  // The workflow changes in the same way as in a project.
  const rule = map.getByRole("region", { name: "When Keeper reviews" });
  await rule.getByText("It reviews only when a changed file").waitFor();
  await button("Change when it reviews").click();
  assert.equal(await rule.locator("textarea").inputValue(), "server/\n*.sql");
  assert.equal(await rule.getByText(/merged pull request/).count(), 0);
  await views("rule", map, rule);
  await rule.locator("textarea").fill("migrations/");
  await rule.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Choice saved").waitFor();
  await map.getByLabel("Reviewers for one pull request").selectOption("3");
  await page.getByText("Limit saved").waitFor();
  await map.getByRole("switch", { name: /Use this workflow/ }).click();
  await map.getByText("Off", { exact: true }).waitFor();
  await narrow();
  assert(await fits(map));
  await wide();

  // Its bots are only here: no search and no form to start an agent has them.
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox", { name: "Search" }).fill("First reader");
  await dialog.getByText(/^No /).first().waitFor();
  assert.equal(await dialog.locator(".row").count(), 0);
  await page.keyboard.press("Escape");
  await button("notes").first().click();
  await demo.tabs.getByText("Team").click();
  await map.getByText("This project has no bots yet.").waitFor();
  assert.equal(await rows.count(), 0);
});

// The empty page, and the team of a project.
const fromProject = proveDemo(async (demo) => {
  const { page, map, dialog, button, tabs, nav, fits, narrow, wide } = demo;
  const { line, copied, says, never, toast } = parts(demo);
  const views = viewsOf(demo);
  const areas = areaViewsOf(demo);
  const rows = map.locator(".row.bot");
  await button("My team").click();
  while (await rows.count()) {
    const count = await rows.count();
    await rows.first().click();
    await button("Delete").click();
    await button("Delete bot").click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await rows.count(), count - 1);
  }
  await map.getByText("Set up your usual bots").waitFor();
  await map.getByText(sentence).waitFor();
  await map.getByRole("button", { name: "New bot" }).waitFor();
  assert.deepEqual(await map.locator(".row b").allInnerTexts(), [
    ...["Android", "Recipes", "Plants", "Songs"],
  ]);
  await areas("empty", map);

  // Without a team, no project offers one.
  const project = async (name) => {
    await nav.getByRole("button", { name: "Projects", exact: true }).click();
    await map.getByText(name, { exact: true }).first().click();
  };
  await project("notes");
  await tabs.getByText("Team").click();
  await map.getByText("Ducky suggests these two").waitFor();
  assert.equal(await button("Add my team").count(), 0);
  await project("recipes");
  await tabs.getByText("Team").click();
  assert.equal(await button("Add my team").count(), 0);
  await button("Use as my team").waitFor();
  await nav.getByRole("button", { name: "Projects", exact: true }).click();
  await button("Add project").click();
  await demo.pickFolder("pantry");
  await says("Main checkout");
  await never("No bots for now");
  await never("Start with my team");
  await page.keyboard.press("Escape");

  // Each bot with its kind, its setup and its full instructions.
  await button("My team").click();
  await map.getByRole("button", { name: /^Recipes/ }).click();
  await says("Recipes does not change.");
  await never(/already has bots/);
  const stopwatch = line("Stopwatch");
  await stopwatch.getByText("Reviewer", { exact: true }).waitFor();
  await stopwatch.getByText(/Paseo · Claude Code · Claude ·/).waitFor();
  const text = stopwatch.getByLabel("Instructions");
  assert.equal(await text.inputValue(), "Look only at what makes a page slow.");
  const all = line("Chief of Staff").getByLabel("Instructions");
  assert(await all.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  await says("Stopwatch reviews only when more than documentation changed.");
  await says("!docs/");
  await says("starts 2 reviews");
  await views("as-team");
  await narrow();
  await touchable(dialog);
  await wide();

  // A bot of a step that stays, then an empty step.
  await copied("Taster").uncheck();
  await says("“A pull request opens” loses Taster and keeps its other bots.");
  // The only one that is left always reviews.
  await never(/Stopwatch reviews only when/);
  await copied("Untangler").uncheck();
  await says(/“A pull request has conflicts” loses Untangler, becomes empty/);
  await copied("Taster").check();
  await never(/loses Taster/);
  await copied("Taster").uncheck();
  await text.fill("Look at the slow pages.");
  await views("as-team-less");
  await button("Use as my team").click();
  await toast.getByText("My team saved").waitFor();
  await dialog.waitFor({ state: "hidden" });
  const names = await rows.locator("b").allInnerTexts();
  assert(names.includes("Stopwatch") && !names.includes("Taster"));
  await rows.filter({ hasText: "Stopwatch" }).click();
  await says("Look at the slow pages.");
  await page.keyboard.press("Escape");
  const conflicts = map.getByLabel("A pull request has conflicts", {
    exact: true,
  });
  await conflicts.getByText("Empty. It starts nothing.").waitFor();

  // The project is as it was, and a second copy says what it replaces.
  await project("recipes");
  await tabs.getByText("Team").click();
  await rows.filter({ hasText: "Stopwatch" }).click();
  await says("Look only at what makes a page slow.");
  await page.keyboard.press("Escape");
  await project("plants");
  await tabs.getByText("Team").click();
  await button("Use as my team").click();
  await says(/^My team already has bots\. This copy replaces them: Cook,/);
  await views("replace");
  await button("Cancel").click();
  await button("My team").click();
  assert.deepEqual(await rows.locator("b").allInnerTexts(), names);
  await project("plants");
  await tabs.getByText("Team").click();
  await button("Use as my team").click();
  await button("Replace my team").click();
  await toast.getByText("My team saved").waitFor();
  await button("My team").click();
  assert.deepEqual((await rows.locator("b").allInnerTexts()).sort(), [
    ...["Assistant", "Beetle", "Botanist", "Chief of Staff", "Gardener"],
    ...["Heron", "Rabbit", "Robin", "Turtle"],
  ]);
  assert(await fits(map));
});

// Add project, for each owner and each state of the folder.
const adding = proveDemo(async (demo) => {
  const { page, map, dialog, button, tabs, field, shot, pickFolder } = demo;
  const { narrow, wide, fits, remove, nav } = demo;
  const { line, copied, says, never, group, toast } = parts(demo);
  const views = viewsOf(demo);
  const add = button("Add");
  const open = async (folder) => {
    await nav.getByRole("button", { name: "Projects", exact: true }).click();
    await button("Add project").click();
    await pickFolder(folder);
  };

  // The own repository starts with the team, and says all of it while it is closed.
  await open("pantry");
  await group.getByText("Start with my team").waitFor();
  await says("This repository belongs to your GitHub account.");
  await says(starts);
  await says(
    "Reviews are posted as sample-owner, and only people with access to this repository can read them.",
  );
  await says("Keeper reviews only when a changed file is in its list.");
  await says("*.sql");
  await says("Check that each list fits the folders of this repository.");
  await says("It starts no agent and changes no file of the project.");
  assert.equal(await copied("Reader").count(), 0);
  await views("add-own");
  await button("Change bots").click();
  await copied("Judge").uncheck();
  await says("“Everything else ended” loses Judge, becomes empty");
  await line("Reader").getByLabel("Instructions").fill("Read it twice.");
  await line("Judge").getByText("Not copied").waitFor();
  await group.getByText("Keeper", { exact: true }).first().waitFor();
  await narrow();
  await touchable(dialog);
  assert(await fits(dialog));
  await wide();
  // Closed again, it keeps what the owner chose.
  await button("Change bots").click();
  await never("Not copied");
  await says("“Everything else ended” loses Judge");
  await add.click();
  await toast.getByText("Project linked, 5 bots added").waitFor();
  await map.getByRole("heading", { level: 1, name: "pantry" }).waitFor();
  await tabs.getByText("Team").click();
  const rows = map.locator(".row.bot");
  assert.deepEqual(await rows.locator("b").allInnerTexts(), [
    ...["Builder", "Helper", "Keeper", "Reader", "Sage"],
  ]);
  await rows.filter({ hasText: "Reader" }).click();
  await says("Read it twice.");
  await page.keyboard.press("Escape");
  await tabs.getByText("Workflow").click();
  await map.getByText("On", { exact: true }).waitFor();
  assert.equal(await map.getByLabel("Who merges?").inputValue(), "you");
  assert.equal(
    await map.getByLabel("Reviewers for one pull request").inputValue(),
    "4",
  );
  await map
    .getByRole("region", { name: "When Keeper reviews" })
    .getByText("It reviews only when a changed file is in its list.")
    .waitFor();
  // The team is as it was.
  await button("My team").click();
  await rows.filter({ hasText: "Judge" }).waitFor();

  // A folder that is only in Paseo: the list opens for the bot that uses Orca.
  await open("bakery");
  await line("Helper").getByText("Orca is not available here.").waitFor();
  assert(await add.isDisabled());
  await says("Make the choice that is missing in the list of bots");
  await line("Helper").scrollIntoViewIfNeeded();
  await views("add-missing-tool");
  // The other tool is one answer, and another setup is one too.
  await button("Change agents").click();
  await dialog.getByLabel(/^Orca/).check();
  await never("Orca is not available here.");
  await add.click({ trial: true });
  await dialog.getByLabel(/^Orca/).uncheck();
  await line("Helper").getByText("Orca is not available here.").waitFor();
  assert(await add.isDisabled());
  await line("Helper")
    .getByRole("combobox", { name: "Orchestrator", exact: true })
    .selectOption("paseo");
  // Its account is not in Paseo, and Ducky chooses none.
  const account = line("Helper").getByRole("combobox", {
    name: "Account",
    exact: true,
  });
  await account.waitFor();
  assert.equal(await account.inputValue(), "");
  await never("Set as project default");
  assert(await add.isDisabled());
  await account.selectOption("claude-personal");
  await add.click({ trial: true });
  assert.equal(await field("Account").inputValue(), "claude-personal");
  await add.click();
  await toast.getByText("Project linked, 6 bots added").waitFor();
  await tabs.getByText("Team").click();
  await rows
    .filter({ hasText: "Helper" })
    .getByText(/Paseo · Claude Code · Claude \(Personal\)/)
    .waitFor();

  // Someone else owns it. The owner can still want the team.
  await open("garden");
  await group.getByText("No bots for now").waitFor();
  await says(
    "This repository belongs to example, and not to your GitHub account.",
  );
  await never("Reviews are posted");
  await views("add-other");
  await button("Change bots").click();
  await dialog.getByLabel("Start with my team").check();
  await says("posted as sample-owner, and everyone can read them.");
  await line("Helper").getByText("Orca is not available here.").waitFor();
  await copied("Helper").uncheck();
  await add.click({ trial: true });
  for (const name of ["Builder", "Reader", "Keeper", "Judge", "Sage"])
    await copied(name).uncheck();
  await says("Choose at least one bot, or No bots for now.");
  assert(await add.isDisabled());
  await dialog.getByLabel("No bots for now").check();
  await add.click();
  await toast.getByText("Demo · Project linked", { exact: true }).waitFor();
  await tabs.getByText("Team").click();
  await map.getByText("This project has no bots yet.").waitFor();

  // Ducky cannot tell, so it starts nothing and says why.
  await open("attic");
  await says("Ducky could not check whose repository this is.");
  await group.getByText("No bots for now").waitFor();
  await add.click({ trial: true });
  await views("add-unchecked");
  await page.keyboard.press("Escape");

  // A project that left Ducky still has its bots.
  await nav.getByRole("button", { name: "Projects", exact: true }).click();
  await remove("recipes");
  await button("Confirm removal").click();
  await dialog.waitFor({ state: "hidden" });
  await open("recipes");
  await group.getByText("Keeps its 11 bots").waitFor();
  await says("They stay as they are, with their workflow");
  assert.equal(await button("Change bots").count(), 0);
  await shot("add-kept");
  await add.click();
  await dialog.waitFor({ state: "hidden" });
  await map.getByText("recipes", { exact: true }).click();
  await tabs.getByText("Team").click();
  assert.equal(await rows.count(), 11);
});

// Add my team to a project that is in Ducky.
const existing = proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, narrow, wide, fits } = demo;
  const { line, copied, says, never, toast } = parts(demo);
  const views = viewsOf(demo);
  const areas = areaViewsOf(demo);
  const rows = map.locator(".row.bot");
  const project = async (id) => {
    await page.evaluate((id) => (location.hash = "projects/" + id), id);
    await map.getByRole("heading", { level: 1, name: id }).waitFor();
    await tabs.getByText("Team").click();
  };

  // First, with the two suggested ones below.
  await project("notes");
  const first = map.locator(".add-team");
  await first.getByText("Builder, Reader, Keeper, Judge").waitFor();
  const { y } = await button("Create both").boundingBox();
  assert((await first.boundingBox()).y < y);
  await areas("bots-none", map, first);
  await button("Add my team").click();
  await says(starts);
  await says("posted as sample-owner, and everyone can read them.");
  await line("Helper").getByText("Orca is not available for this").waitFor();
  assert(await button("Add my team").last().isDisabled());
  await copied("Helper").uncheck();
  await views("add-all");
  await dialog.getByRole("button", { name: "Add my team" }).click();
  await toast.getByText("5 bots added").waitFor();
  assert.equal(await rows.count(), 5);

  // Only the kinds that are missing, and one of them has a name that is taken.
  await project("recipes");
  const before = await rows.count();
  await useTheme(page, "dark");
  await areas("bots-some", map, button("Use as my team"));
  await button("Add my team").click();
  await says("Ducky adds only the bots whose kind is missing in recipes.");
  await says("nor its workflow, nor its number of reviewers");
  assert.equal(await dialog.getByRole("listitem").count(), 2);
  await never(/the workflow opens|loses/);
  const name = line("Sage").getByLabel("Name of the copy");
  await says("Another bot of this project is called Sage.");
  // The other copy cannot have the same new name.
  await name.fill("Helper");
  await says("Another bot of this project is called Helper.");
  await views("add-taken");
  await name.fill("Scribe");
  await never(/Another bot of this project/);
  assert(await name.isVisible());
  await copied("Helper").uncheck();
  await narrow();
  assert(await fits(dialog));
  await wide();
  await dialog.getByRole("button", { name: "Add my team" }).click();
  await toast.getByText("1 bot added").waitFor();
  assert.equal(await rows.count(), before + 1);
  await rows.getByText("Scribe").waitFor();
  await tabs.getByText("Workflow").click();
  assert.equal(
    await map.getByLabel("Reviewers for one pull request").inputValue(),
    "6",
  );

  // With every kind, there is nothing to offer.
  await page.goto(base + "/?demo#projects/browser");
  await page.reload();
  await tabs.getByText("Team").click();
  await button("Use as my team").waitFor();
  assert.equal(await button("Add my team").count(), 0);
});

// The keyboard is enough for all of it.
const keyboard = proveDemo(async (demo) => {
  const { page, map, dialog, button, tabs, field } = demo;
  const { line, copied, says } = parts(demo);
  async function reach(target, key = "Tab") {
    for (let i = 0; i < 80 && !(await focused(target)); i++)
      await page.keyboard.press(key);
    assert(await focused(target));
  }
  const press = async (target, key) => {
    await reach(target, key);
    await page.keyboard.press("Enter");
  };
  await button("My team").focus();
  await page.keyboard.press("Enter");
  await press(map.getByRole("button", { name: "New bot" }));
  await dialog.getByLabel("Name").fill("Night reader");
  await field("Account").waitFor({ state: "detached" });
  await press(button("Create bot"));
  await map.locator(".row.bot").getByText("Night reader").waitFor();

  await page.evaluate(() => (location.hash = "projects/recipes"));
  await press(tabs.getByRole("button", { name: /^Team/ }));
  await press(map.getByRole("button", { name: "Use as my team" }));
  await reach(copied("Quiet taster"));
  await page.keyboard.press("Space");
  await line("Quiet taster").getByText("Not copied").waitFor();
  await press(button("Replace my team"));
  await page.getByText("My team saved").waitFor();
  await dialog.waitFor({ state: "hidden" });

  // The menu is before the page, and the agents of the project are after its bots.
  await press(button("Projects").first(), "Shift+Tab");
  await press(map.getByRole("button", { name: "Add project" }));
  await press(
    dialog.getByRole("button", { name: /^garden Git repository/ }).first(),
  );
  await press(button("Change bots"));
  await reach(dialog.getByLabel("No bots for now"));
  await page.keyboard.press("ArrowLeft");
  assert(await dialog.getByLabel("Start with my team").isChecked());
  // The account of this one is signed out.
  await reach(copied("Swift"));
  await page.keyboard.press("Space");
  await press(button("Add"));
  await page.getByText("Project linked, 9 bots added").waitFor();

  await page.evaluate(() => (location.hash = "projects/notes"));
  await press(tabs.getByRole("button", { name: /^Team/ }));
  await press(map.getByRole("button", { name: "Add my team" }));
  await reach(copied("Swift"));
  await page.keyboard.press("Space");
  await press(dialog.getByRole("button", { name: "Add my team" }));
  await dialog.waitFor({ state: "hidden" });
  await map.locator(".row.bot").getByText("Cook").waitFor();
  assert.equal(await map.locator(".row.bot").count(), 9);
});

const root = "/work/own";
const id = "11111111-1111-4111-8111-111111111111";

// A server that remembers, and that fails when the proof wants it.
async function serve(page) {
  const [first, second] = [
    bot(teamId, "First", {
      ...{ kind: "reviewer", comments: true, instructions: "Read all." },
    }),
    bot(teamId, "Second", { instructions: "Write little." }),
  ];
  const server = { sent: [], first, second, copies: 0, owners: 0 };
  const overview = {
    ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
    ...{ csrf: "proof", bots: [first, second], sources: [], projects: [] },
    limits: { running: 3, projects: [{ sourceId: teamId, reviewers: 5 }] },
    workflows: {
      ...{ runs: [], rules: [] },
      saved: [
        {
          ...{ sourceId: teamId, on: true, openPR: true, fix: "author" },
          review: [first.id],
        },
      ],
    },
  };
  server.overview = overview;
  const project = withServices({
    ...{ id, name: "own", repository: "someone/own", sourceId: root },
    ...{ workspaceId: root, workspaceName: "Base" },
    tasks: { tracker: "github" },
  });
  server.add = () => {
    if (overview.sources.length) return;
    overview.sources = [
      {
        ...{ id: root, name: "own", repository: "someone/own" },
        ...{ orchestrators: ["paseo"], canStart: true, workspaceCount: 1 },
        workspaces: [{ id: root, name: "Base" }],
      },
    ];
    overview.projects = [project];
  };
  // Another device changes the team.
  server.write = (bot, instructions) => {
    overview.bots = overview.bots.map((b) =>
      b.id === bot.id ? { ...b, instructions } : b,
    );
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      const value = request.postDataJSON();
      server.sent.push([pathname, value]);
      if (pathname === "/api/projects") {
        server.add();
        return answer({ project });
      }
      await server.held?.promise;
      if (server.refused) return answer({ error: server.refused }, 409);
      if (!isCopied(value, overview.bots)) {
        const problem = copyProblem(value, overview, "someone/own");
        if (problem) return answer({ error: problem }, 409);
        Object.assign(
          overview,
          withCopy(overview, copyOf(value, overview), value.to),
        );
        server.copies++;
      }
      return server.lost ? route.abort() : answer({ ok: true });
    }
    if (pathname === "/api/folders")
      return answer({
        ...{ id: "/work", name: "~/work" },
        folders: [{ id: root, name: "own", git: true, added: false }],
      });
    if (pathname === "/api/folder")
      return answer({
        ...{ id: root, name: "own", repository: "someone/own" },
        added: overview.sources.length > 0,
        tools: [
          { id: "paseo", known: overview.sources.length > 0 },
          { id: "orca", known: false, problem: "Orca is not installed." },
        ],
        workspaces: overview.sources[0]?.workspaces ?? [],
        links: overview.projects.map((p) => ({ ...p, gone: false })),
      });
    if (pathname.endsWith("/commenter")) {
      server.owners++;
      await server.owner?.promise;
      return server.unknown
        ? answer({ error: "GitHub is away." }, 502)
        : answer({ account: "Someone", audience: "public" });
    }
    if (pathname === "/api/accounts")
      return answer({
        accounts: [
          { id: "one", name: "One", usable: !server.signedOut },
          { id: "two", name: "Two", usable: true },
        ],
      });
    if (pathname === "/api/models")
      return answer([
        { id: "sample-model", model: "Sample", thinkingOptionIds: ["low"] },
      ]);
    if (server.silent && pathname === "/api/snapshot") return route.abort();
    return answer(overview);
  });
  return server;
}

const copiesOf = ({ sent }) =>
  sent.flatMap(([path, value]) => (path === "/api/team/copy" ? value : []));

// The project was added, and then the copy failed.
const halfway = prove(async (tools) => {
  const { page, base, map, dialog, button, tabs } = tools;
  const { says, never, group, line, toast } = parts(tools);
  const views = viewsOf(tools);
  const server = await serve(page);
  const fresh = dialog.getByRole("button", { name: /^own Git repository/ });
  const open = async () => {
    await page.goto(base + "/#projects");
    await button("Add project").click();
    await fresh.click();
  };

  // Add waits for the owner of the repository, unless the owner of Ducky chose.
  server.owner = Promise.withResolvers();
  await open();
  await says("Checking whose repository this is…");
  assert(await button("Add").isDisabled());
  await tools.shot("add-checking");
  await button("Change bots").click();
  await dialog.getByLabel("No bots for now").check();
  assert(await button("Add").isEnabled());
  server.owner.resolve();
  // The answer changes nothing that was chosen.
  await says("This repository belongs to your GitHub account.");
  assert(await dialog.getByLabel("No bots for now").isChecked());
  await button("Close").click();

  // It fails, and only the copy is left. The owner replaced an account before.
  server.signedOut = true;
  await open();
  await group.locator("b").getByText("Start with my team").waitFor();
  const accounts = ["First", "Second"].map((name) =>
    line(name).getByRole("combobox", { name: "Account", exact: true }),
  );
  for (const account of accounts) await account.selectOption("two");
  await line("Second").getByLabel("Instructions").fill("Write less.");
  server.refused = "First could not be copied.";
  server.held = Promise.withResolvers();
  await button("Add").click();
  await button("Adding…").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor();
  server.held.resolve();
  await says("is in Ducky. Its bots were not copied.");
  await says("First could not be copied.");
  for (const name of [
    "Repository",
    "Agents",
    "Tasks",
    "Code",
    "Crashes",
    "Workspace",
  ])
    assert.equal(await dialog.getByRole("group", { name }).count(), 0, name);
  await never(/already linked/);
  for (const account of accounts)
    assert.equal(await account.inputValue(), "two");
  await views("half-added");
  // The same new bots, and no second project.
  await button("Try again").click();
  await button("Try again").waitFor();
  server.refused = undefined;
  await button("Try again").click();
  await toast.getByText("Project linked, 2 bots added").waitFor();
  await map.getByRole("heading", { level: 1, name: "own" }).waitFor();
  assert.equal(
    server.sent.filter(([path]) => path === "/api/projects").length,
    1,
  );
  const copies = copiesOf(server);
  assert.equal(copies.length, 3);
  assert.deepEqual(copies[1], copies[0]);
  assert.deepEqual(copies[2], copies[0]);
  assert.equal(copies[0].bots[1].instructions, "Write less.");
  await tabs.getByText("Team").click();
  assert.equal(await map.locator(".row.bot").count(), 2);
});

// The dialog closes before the copy fails.
const closed = prove(async (tools) => {
  const { page, base, dialog, button } = tools;
  const { toast, says } = parts(tools);
  const server = await serve(page);
  await page.goto(base + "/#projects");
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^own Git repository/ }).click();
  await says("Start with my team");
  server.refused = "Paseo does not answer.";
  server.held = Promise.withResolvers();
  await button("Add").click();
  await button("Adding…").waitFor();
  await page.evaluate(() => (location.hash = "agents"));
  await dialog.waitFor({ state: "hidden" });
  server.held.resolve();
  await toast
    .getByText(
      "The project is in Ducky, but its bots were not copied. Paseo does not answer.",
    )
    .waitFor();
  assert.equal(new URL(page.url()).hash, "#agents");

  // The project is in Ducky now, so whose repository it is changes nothing. Ducky asks
  // only when the owner wants the team.
  server.refused = undefined;
  await page.goto(base + "/#projects");
  const { owners } = server;
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^own Git repository/ }).click();
  await says("This project is in Ducky already.");
  await button("Change bots").click();
  assert.equal(server.owners, owners);
  await dialog.getByLabel("Start with my team").check();
  await says("Reviews are posted as Someone, and everyone can read them.");
  assert.equal(server.owners, owners + 1);
});

// The answer is lost, so the form looks for the new bots.
const lost = prove(async (tools) => {
  const { page, base, map, dialog, button, tabs } = tools;
  const { says, never } = parts(tools);
  const server = await serve(page);
  await page.goto(base + "/#projects");
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^own Git repository/ }).click();
  await says("Start with my team");
  server.lost = true;
  await button("Add").click();
  await says("The bots are in this project.");
  await never(/changed since you opened|not copied/);
  await viewsOf(tools)("lost-answer");
  await button("Done").click();
  await map.getByRole("heading", { level: 1, name: "own" }).waitFor();

  // Without an answer about the bots either, asking again copies nothing twice.
  server.overview.bots = [server.first, server.second];
  await page.reload();
  await tabs.getByText("Team").click();
  await button("Add my team").click();
  await dialog.getByRole("listitem").first().waitFor();
  const send = dialog.getByRole("button", { name: "Add my team" });
  await send.click({ trial: true });
  server.silent = true;
  await send.click();
  await says("It never copies the same bots twice.");
  assert.equal(server.copies, 2);
  server.lost = false;
  await button("Try again").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(server.copies, 2);
  server.silent = false;
  await later(map.locator(".row.bot").first(), { within: 20_000 });
  assert.equal(await map.locator(".row.bot").count(), 2);
});

// My team changes on another device while a form is open.
const changing = prove(async (tools) => {
  const { page, base, map, dialog, button, tabs } = tools;
  const { says, never, line, copied } = parts(tools);
  const server = await serve(page);
  server.add();
  await page.goto(base + "/#projects/" + id);
  await tabs.getByText("Team").click();
  await button("Add my team").click();
  const text = (name) => line(name).getByLabel("Instructions");
  await text("First").fill("Mine.");
  await text("Second").fill("Mine too.");
  const send = dialog.getByRole("button", { name: "Add my team" });
  await send.click({ trial: true });

  // The page can lose Ducky for a moment. The form keeps everything.
  server.silent = true;
  await later(page.getByText("Cannot refresh Ducky."), { within: 20_000 });
  assert.equal(await text("First").inputValue(), "Mine.");
  server.silent = false;
  server.write(server.first, "Read all, twice.");
  const news = dialog.getByText("changed since you opened this form.");
  await later(news, { within: 20_000 });
  assert(await send.isDisabled());
  // The bot that changed shows its new state, and the other one what was written.
  assert.equal(await text("First").inputValue(), "Read all, twice.");
  assert.equal(await text("Second").inputValue(), "Mine too.");
  await viewsOf(tools)("changed");
  await button("I checked it").click();
  await news.waitFor({ state: "detached" });
  await send.click({ trial: true });

  // Ducky knows about a change before the page does.
  server.write(server.second, "Write nothing.");
  await send.click();
  await news.waitFor();
  assert.equal(await news.count(), 1);
  assert.equal(server.copies, 0);
  assert.equal(await text("Second").inputValue(), "Write nothing.");
  await button("I checked it").click();
  await send.click({ trial: true });

  // An account that is signed out since then has to be chosen again.
  server.signedOut = true;
  server.refused = "The account of First is signed out.";
  await send.click();
  await says("The account of First is signed out.");
  const account = line("First").getByRole("combobox", {
    name: "Account",
    exact: true,
  });
  await account.waitFor();
  assert.equal(await account.inputValue(), "");
  assert(await button("Try again").isDisabled());
  await viewsOf(tools)("signed-out");
  await account.selectOption("two");
  await copied("Second").uncheck();
  server.refused = undefined;
  await button("Try again").click();
  await dialog.waitFor({ state: "hidden" });
  await never(/changed since/);
  assert.equal(server.copies, 1);
  const last = copiesOf(server).at(-1);
  assert.equal(last.bots.length, 1);
  assert.equal(last.bots[0].settings.account, "two");
});

await Promise.all([filled, fromProject, adding, existing, keyboard]);
await Promise.all([halfway, closed, lost, changing]);
